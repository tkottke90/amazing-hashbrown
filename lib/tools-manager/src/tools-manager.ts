import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ToolDefinition, ToolCall } from '@tkottke90/inference-adapter';
import type {
  RegisteredTool,
  McpServerConfig,
  McpConfigFile,
  McpPromptInfo,
  McpPromptMessage,
  McpResourceContents,
  McpResourceInfo,
} from './types.js';
import { readMcpConfig, writeMcpConfig, parseMcpSource } from './internal/mcp-config.js';
import { buildMcpClient, fetchAllMcpTools } from './internal/mcp-client.js';
import type { McpServerStatus } from './internal/mcp-client.js';
import type { MultiServerMCPClient } from '@langchain/mcp-adapters';

const MCP_FILE = 'mcp.json';

export class ToolsManager {
  private readonly configDir: string;
  private readonly mcpFilePath: string;

  private builtins: Map<string, RegisteredTool> = new Map();
  private mcpTools: Map<string, RegisteredTool> = new Map();
  private mcpResources: McpResourceInfo[] = [];
  private mcpPrompts: McpPromptInfo[] = [];
  private mcpClients: Map<string, MultiServerMCPClient> = new Map();
  private mcpServerStatuses: Map<string, McpServerStatus> = new Map();
  private mcpConfig: McpConfigFile = { mcpServers: {} };
  private mcpInitialized = false;
  // Bumped on every client rebuild. A fetch that started against an older
  // generation discards its result rather than overwriting newer state.
  private generation = 0;
  private inflight: Promise<void> | undefined;
  private readonly buildClients: typeof buildMcpClient;
  private readonly fetchTimeoutMs: number | undefined;

  constructor(opts: {
    configDir: string;
    // Seams for tests; production takes the defaults.
    buildClients?: typeof buildMcpClient;
    fetchTimeoutMs?: number;
  }) {
    this.configDir = opts.configDir;
    this.buildClients = opts.buildClients ?? buildMcpClient;
    this.fetchTimeoutMs = opts.fetchTimeoutMs;
    this.mcpFilePath = join(opts.configDir, MCP_FILE);
  }

  async boot(): Promise<void> {
    await mkdir(this.configDir, { recursive: true });
    let fileExists = true;
    try {
      await readFile(this.mcpFilePath);
    } catch {
      fileExists = false;
    }
    if (!fileExists) {
      this.mcpConfig = { mcpServers: {} };
      await writeMcpConfig(this.mcpFilePath, this.mcpConfig);
    } else {
      this.mcpConfig = await readMcpConfig(this.mcpFilePath);
    }
    this.mcpClients = this.buildClients(this.mcpConfig);
    this.mcpInitialized = false;
  }

  async close(): Promise<void> {
    for (const client of this.mcpClients.values()) await client.close();
    this.mcpTools.clear();
    this.mcpInitialized = false;
    this.mcpClients = new Map();
  }

  // ── Built-in registration ────────────────────────────────────────────────

  // Keyed by boundName, not name — for a builtin these are the same value
  // (callers construct RegisteredTool with boundName: name; no collision
  // risk since builtin ids are curated), but keying consistently by
  // boundName everywhere means _allTools()/execute() never need to know
  // which source a tool came from.
  register(tool: RegisteredTool): void {
    this.builtins.set(tool.boundName, tool);
  }

  // ── MCP server management ────────────────────────────────────────────────

  async importMcpConfig(source: string | Buffer): Promise<void> {
    const imported = await parseMcpSource(source);
    this.mcpConfig = { mcpServers: { ...imported.mcpServers } };
    await writeMcpConfig(this.mcpFilePath, this.mcpConfig);
    await this._resetMcpClient();
  }

  async addMcpServer(name: string, config: McpServerConfig): Promise<void> {
    if (name in this.mcpConfig.mcpServers) {
      throw new Error(`MCP server "${name}" already exists`);
    }
    this.mcpConfig.mcpServers[name] = config;
    await writeMcpConfig(this.mcpFilePath, this.mcpConfig);
    await this._resetMcpClient();
  }

  async editMcpServer(name: string, config: Partial<McpServerConfig>): Promise<void> {
    this.assertMcpServerExists(name);
    const existing = this.mcpConfig.mcpServers[name]!;
    // Cast required: spreading Partial<union> does not narrow the discriminated union
    this.mcpConfig.mcpServers[name] = { ...existing, ...config } as McpServerConfig;
    await writeMcpConfig(this.mcpFilePath, this.mcpConfig);
    await this._resetMcpClient();
  }

  async removeMcpServer(name: string): Promise<void> {
    this.assertMcpServerExists(name);
    delete this.mcpConfig.mcpServers[name];
    await writeMcpConfig(this.mcpFilePath, this.mcpConfig);
    await this._resetMcpClient();
  }

  listMcpServers(): Record<string, McpServerConfig> {
    return { ...this.mcpConfig.mcpServers };
  }

  // ── Runtime ──────────────────────────────────────────────────────────────

  async getTools(filter?: string[]): Promise<ToolDefinition[]> {
    await this._ensureMcpInitialized();
    // Cast required: RegisteredTool.parameters uses local zod; ToolDefinition.parameters
    // uses inference-adapter's zod — structurally identical but different module instances.
    const definitions = this._allTools().map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    })) as unknown as ToolDefinition[];
    if (!filter || filter.length === 0) return definitions;
    const allowed = new Set(filter);
    return definitions.filter((d) => allowed.has(d.name));
  }

  // Forces a fresh MCP fetch, bypassing the "only fetch once, ever, until a
  // config change resets it" gate _ensureMcpInitialized normally applies.
  // Clients are rebuilt first: MultiServerMCPClient caches each server's tool
  // list, so re-asking an existing one would never see added or removed tools.
  // Used after a config change and by an explicit user-triggered refresh — routine
  // calls (getTools()/execute()) deliberately do NOT get this, so they never
  // reconnect to every server on every chat turn.
  async refreshMcpTools(): Promise<void> {
    await this._resetMcpClient();
    await this._ensureMcpInitialized();
  }

  // call.name is expected to be a boundName (both Maps below are keyed by
  // it) — for an MCP tool that's the server-qualified form
  // (mcpBoundName), not the bare tool name.
  async execute(call: ToolCall): Promise<unknown> {
    await this._ensureMcpInitialized();
    const builtin = this.builtins.get(call.name);
    if (builtin !== undefined) return builtin.execute(call.arguments);
    const mcpTool = this.mcpTools.get(call.name);
    if (mcpTool !== undefined) return mcpTool.execute(call.arguments);
    throw new Error(`Unknown tool: "${call.name}"`);
  }

  // ── Resources and prompts ────────────────────────────────────────────────
  // Disabled servers have no client, so they are absent from every method.

  async listResources(): Promise<McpResourceInfo[]> {
    await this._ensureMcpInitialized();
    return [...this.mcpResources];
  }

  async listPrompts(): Promise<McpPromptInfo[]> {
    await this._ensureMcpInitialized();
    return [...this.mcpPrompts];
  }

  async readResource(server: string, uri: string): Promise<McpResourceContents[]> {
    const client = await this._reachableClient(server);
    return client.readResource(server, uri);
  }

  async getPrompt(
    server: string,
    name: string,
    args: Record<string, string> = {},
  ): Promise<McpPromptMessage[]> {
    const client = await this._reachableClient(server);
    const mcp = await client.getClient(server);
    if (!mcp) throw new Error(`MCP server "${server}" is unreachable`);
    const result = await mcp.getPrompt({ name, arguments: args });
    return result.messages as McpPromptMessage[];
  }

  private async _reachableClient(server: string): Promise<MultiServerMCPClient> {
    await this._ensureMcpInitialized();
    const client = this.mcpClients.get(server);
    if (!client) throw new Error(`Unknown or disabled MCP server: "${server}"`);
    if (this.mcpServerStatuses.get(server) === 'unreachable') {
      throw new Error(`MCP server "${server}" is unreachable`);
    }
    return client;
  }

  list(): RegisteredTool[] {
    return this._allTools();
  }

  // Per-server connected/unreachable outcome of the most recent fetch
  // attempt. Empty until getTools()/list()-triggered initialization has run
  // at least once — this never itself triggers a connection, matching the
  // "no side effects from merely reading state" principle used elsewhere in
  // this app's MCP tooling (e.g. the settings UI never auto-checks on page
  // load).
  getMcpServerStatuses(): Map<string, McpServerStatus> {
    return new Map(this.mcpServerStatuses);
  }

  // ── Private ──────────────────────────────────────────────────────────────

  private async _ensureMcpInitialized(): Promise<void> {
    // Loops so a caller whose fetch was superseded by a config change waits
    // for the newer one instead of returning with no tools.
    while (this.mcpClients.size > 0 && !this.mcpInitialized) {
      if (!this.inflight) {
        const fetch = this._fetchMcp(this.generation).finally(() => {
          if (this.inflight === fetch) this.inflight = undefined;
        });
        this.inflight = fetch;
      }
      await this.inflight;
    }
  }

  private async _fetchMcp(generation: number): Promise<void> {
    const { tools, resources, prompts, statuses } = await fetchAllMcpTools(
      this.mcpClients,
      this.fetchTimeoutMs,
    );
    if (generation !== this.generation) return;
    this.mcpResources = resources;
    this.mcpPrompts = prompts;
    this.mcpTools.clear();
    // Keyed by boundName (server-qualified), not bare name — two servers
    // exposing an identically-named tool must not silently overwrite each
    // other here (the bug this field exists to fix).
    for (const t of tools) this.mcpTools.set(t.boundName, t);
    this.mcpServerStatuses = statuses;
    this.mcpInitialized = true;
  }

  private async _resetMcpClient(): Promise<void> {
    // Swap state synchronously so nothing can fetch from the old clients
    // under the new generation while they are closing.
    const previous = this.mcpClients;
    this.generation++;
    this.inflight = undefined;
    this.mcpTools.clear();
    this.mcpResources = [];
    this.mcpPrompts = [];
    this.mcpServerStatuses = new Map();
    this.mcpInitialized = false;
    this.mcpClients = this.buildClients(this.mcpConfig);
    for (const client of previous.values()) await client.close();
  }

  private _allTools(): RegisteredTool[] {
    return [...this.builtins.values(), ...this.mcpTools.values()];
  }

  private assertMcpServerExists(name: string): void {
    if (!(name in this.mcpConfig.mcpServers)) {
      throw new Error(`MCP server "${name}" not found`);
    }
  }
}
