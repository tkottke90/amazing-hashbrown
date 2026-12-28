// The tool-settings resolver — the one module everything in the tool
// settings redesign reads "is this tool enabled / included by default /
// what does it say" from. config.yaml (via env.tools) is the source of
// truth for every user-editable field; TOOL_CATALOG supplies the built-in/
// wiki/skill-gated defaults, and ToolSettingsStore's SQLite table supplies
// MCP discovery identity (which MCP tools currently exist, their
// as-discovered name/description). This module merges the three into one
// coherent view and is deliberately read-only — writes go through
// tool-settings.handlers.ts directly into config.yaml.
//
// design: docs/superpowers/specs/2026-09-13-tool-settings-redesign-design.md §3

import { env, type McpToolDefaults, type ToolEntry } from '../config/env.js';
import { TOOL_CATALOG, type ToolCategory } from './tool-catalog.js';
import {
  getToolSettingsStore,
  type ToolSettingsStore,
  type ToolSettingRow,
} from '../services/tool-settings-store.js';

// Today's exact SUB_AGENT_TOOLS membership (chat-agent.ts, pre-redesign) —
// kept only as the default-seed list for defaultInclude.subAgent, so an
// unedited config.yaml reproduces today's sub-agent tool set exactly. Not
// an enforcement allowlist anymore; see getSubAgentToolIds() below.
const LEGACY_SUB_AGENT_TOOL_IDS = new Set([
  'wiki_search',
  'wiki_read_page',
  'wiki_locate',
  'wiki_orient',
  'wiki_lint',
  'web_fetch',
  'get_tool_key',
  'rlm_query',
  'search_skills',
  // use_skill and the two Skill-Scoped Tools it unlocks postdate the legacy
  // snapshot but are added deliberately: a sub-agent that can find a skill
  // via search_skills should be able to load it, and a loaded skill is only
  // useful if it can read its own references and run its scripts.
  'use_skill',
  'read_skill_reference',
  'run_skill_script',
  'search_conversation',
  // search_threads postdates the "today's exact membership" snapshot above
  // but is added here deliberately, for symmetry with its read-only
  // sibling search_conversation — a sub-agent that learns another
  // thread's id (e.g. from its own completion notification) should be
  // able to use it the same way a parent chat can.
  'search_threads',
  // search_mcp_tools/use_mcp_tools aren't part of the pre-redesign legacy
  // set either — added here deliberately so a sub-agent gets the same
  // default-on MCP Tool Discovery path chat does, without needing a
  // config.yaml override (issue #408). getSubAgentToolIds() stops gating
  // MCP tools themselves at all (see chat-agent.ts's buildSubAgentAgent),
  // but these two discovery tools are ordinary built-ins and still go
  // through this membership check like everything else here.
  'search_mcp_tools',
  'use_mcp_tools',
  // Read-only MCP resource and prompt access, on for sub-agents too.
  'list_mcp_resources',
  'read_mcp_resource',
  'list_mcp_prompts',
  'get_mcp_prompt',
  // alwaysOn forces defaultInclude.chat/.autonomous but not .subAgent — added
  // explicitly so a sub-agent gets the same self-knowledge lookup a parent
  // chat does. Pure read, zero side effects, fits a sub-agent's read-only
  // tool constraint cleanly (issue #416).
  'search_harness_docs',
]);

// Tools that are structurally incompatible with a sub-agent run, not just
// "risky" — ask_user's interrupt() has nothing watching to resume it in a
// sub-agent run (hangs), and spawn_sub_agent has no nesting-depth guard, so
// allowing it would let a sub-agent spawn another sub-agent unbounded.
// Hard-excluded here (never toggleable, regardless of config.yaml), not
// merely defaulted off.
const SUB_AGENT_HARD_EXCLUDED_IDS = new Set(['ask_user', 'spawn_sub_agent']);

export interface ResolvedDefaultInclude {
  chat: boolean;
  subAgent: boolean;
  autonomous: boolean;
}

export interface ResolvedToolSettingItem {
  toolId: string;
  name: string;
  description: string;
  category: ToolCategory | 'mcp';
  alwaysOn: boolean;
  mcpServer: string | null;
  lastSeenAt: string | null;
  lastStatus: ToolSettingRow['lastStatus'];
  enabled: boolean;
  defaultInclude: ResolvedDefaultInclude;
  instructions: string;
  // Opt-in per-tool result caching — see getCacheableToolIds() below. No
  // catalog-level default for either: MCP tools (the only tools this
  // actually enforces for, today) never appear in TOOL_CATALOG, so there's
  // nothing to default from beyond "not configured".
  cacheable: boolean;
  cacheTtlMs: number | null;
  // Tool-specific extra fields for web_fetch/rlm_query/shell_exec, carried
  // through as-is from config.yaml's catchall — everything else has none.
  [extra: string]: unknown;
}

interface CatalogDefaults {
  toolId: string;
  name: string;
  description: string;
  category: ToolCategory | 'mcp';
  alwaysOn: boolean;
  mcpServer: string | null;
  lastSeenAt: string | null;
  lastStatus: ToolSettingRow['lastStatus'];
}

// toolsConfig defaults to the real config.yaml-backed singleton
// (env.tools); every function below accepts it as an optional last
// parameter purely for testability — tests pass a plain object literal
// instead of writing a real config.yaml, no config-manager stubbing needed.
export function getStoredToolEntry(
  toolId: string,
  toolsConfig: Record<string, ToolEntry> = env.tools,
): ToolEntry | undefined {
  return toolsConfig[toolId];
}

export function resolveToolSettings(
  base: CatalogDefaults,
  toolsConfig: Record<string, ToolEntry> = env.tools,
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): ResolvedToolSettingItem {
  const stored = getStoredToolEntry(base.toolId, toolsConfig);

  // alwaysOn catalog tools (wiki tools, complete_task) are forced on for
  // enabled/chat/autonomous regardless of what's stored — same rule the
  // drawer/PATCH handler enforce (docs .../design.md §3, §6 "Global
  // tool-settings API"). subAgent is deliberately NOT forced by alwaysOn:
  // "always available in chat" (why wiki tools are alwaysOn at all — see
  // tool-catalog.ts) is a different guarantee from "safe to hand to an
  // unsupervised sub-agent". Several alwaysOn wiki tools are mutating
  // (wiki_create_page, wiki_update_page, wiki_register_domain, ...) and the
  // pre-redesign hardcoded SUB_AGENT_TOOLS allowlist deliberately excluded
  // every one of them; forcing subAgent true here would silently hand a
  // sub-agent write access the moment its underlying wiki tool became
  // alwaysOn, with no way to turn it back off. subAgent is computed exactly
  // like any other tool's: an explicit stored override, else the legacy
  // membership default.
  // An MCP tool with no explicit override falls back to its server's default
  // (mcpToolDefaults.<slug>.enabled), then to true. The slug is the display
  // id's prefix — hyphen-only, so the first colon is unambiguous (same
  // assumption toBoundMatchKeys() below relies on).
  const mcpServerDefault =
    base.category === 'mcp'
      ? mcpDefaults[base.toolId.slice(0, Math.max(base.toolId.indexOf(':'), 0))]?.enabled
      : undefined;
  const enabled = base.alwaysOn ? true : (stored?.enabled ?? mcpServerDefault ?? true);
  const defaultInclude: ResolvedDefaultInclude = {
    // MCP-category tools default to NOT bound by chat/workspace chat/task
    // runs (issue #408) — every other category still defaults true. `stored`
    // is a config.yaml entry, so an installation that already has an
    // explicit override for a specific MCP tool keeps it unchanged; only the
    // no-override fallback differs by category.
    chat: base.alwaysOn
      ? true
      : (stored?.defaultInclude?.chat ?? (base.category === 'mcp' ? false : true)),
    subAgent: stored?.defaultInclude?.subAgent ?? LEGACY_SUB_AGENT_TOOL_IDS.has(base.toolId),
    autonomous: base.alwaysOn ? true : (stored?.defaultInclude?.autonomous ?? true),
  };

  const KNOWN_FIELDS = new Set([
    'enabled',
    'defaultInclude',
    'description',
    'instructions',
    'cacheable',
    'cacheTtlMs',
  ]);
  const extra = Object.fromEntries(
    Object.entries(stored ?? {}).filter(([key]) => !KNOWN_FIELDS.has(key)),
  );

  return {
    ...extra,
    toolId: base.toolId,
    name: base.name,
    description: stored?.description ?? base.description,
    category: base.category,
    alwaysOn: base.alwaysOn,
    mcpServer: base.mcpServer,
    lastSeenAt: base.lastSeenAt,
    lastStatus: base.lastStatus,
    enabled,
    defaultInclude,
    instructions: stored?.instructions ?? '',
    cacheable: stored?.cacheable ?? false,
    cacheTtlMs: stored?.cacheTtlMs ?? null,
  };
}

function catalogDefaultsFor(entry: (typeof TOOL_CATALOG)[number]): CatalogDefaults {
  return {
    toolId: entry.toolId,
    name: entry.name,
    description: entry.description,
    category: entry.category,
    alwaysOn: entry.alwaysOn,
    mcpServer: null,
    lastSeenAt: null,
    lastStatus: null,
  };
}

function mcpDefaultsFor(row: ToolSettingRow): CatalogDefaults {
  return {
    toolId: row.toolId,
    name: row.name,
    description: row.description,
    category: 'mcp',
    alwaysOn: false,
    mcpServer: row.mcpServer,
    lastSeenAt: row.lastSeenAt,
    lastStatus: row.lastStatus,
  };
}

// The single canonical "every tool the app knows about, fully resolved"
// list — feeds both GET /api/v1/tool-settings (the table) and
// threads.handlers.ts's computeThreadTools (the per-thread drawer). Both
// halves are injectable purely for testability, defaulting to the real
// singletons: toolsConfig to env.tools, store to getToolSettingsStore() (so
// a test that already constructs its own standalone ToolSettingsStore, e.g.
// threads.handlers.test.ts's makeToolsStores(), doesn't have to also boot
// the app's global singleton just to exercise this).
export function listResolvedToolSettings(
  toolsConfig: Record<string, ToolEntry> = env.tools,
  store: ToolSettingsStore = getToolSettingsStore(),
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): ResolvedToolSettingItem[] {
  const catalogItems = TOOL_CATALOG.map((entry) =>
    resolveToolSettings(catalogDefaultsFor(entry), toolsConfig, mcpDefaults),
  );
  // store.list() returns EVERY tool_settings row, including the catalog
  // identity rows seedCatalogDefaults() writes for built-in/wiki/skill-gated
  // tools (kept only so thread_tools' FK has something to reference) — not
  // just actual MCP discovery rows. Without this filter, every catalog tool
  // would be listed twice: once from TOOL_CATALOG above, and again here
  // mislabeled as an MCP tool with mcpServer: null.
  const mcpItems = store
    .list()
    // A disabled server's rows are kept for later, but nothing sees them.
    .filter((row) => row.category === 'mcp' && row.lastStatus !== 'disabled')
    .map((row) => resolveToolSettings(mcpDefaultsFor(row), toolsConfig, mcpDefaults));
  return [...catalogItems, ...mcpItems];
}

export function getGlobalDefaultToolIds(
  toolsConfig: Record<string, ToolEntry> = env.tools,
  store: ToolSettingsStore = getToolSettingsStore(),
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): Set<string> {
  return new Set(
    listResolvedToolSettings(toolsConfig, store, mcpDefaults)
      .filter((t) => t.enabled && t.defaultInclude.chat)
      .map((t) => t.toolId),
  );
}

export function getGloballyEnabledToolIds(
  toolsConfig: Record<string, ToolEntry> = env.tools,
  store: ToolSettingsStore = getToolSettingsStore(),
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): Set<string> {
  return new Set(
    listResolvedToolSettings(toolsConfig, store, mcpDefaults)
      .filter((t) => t.enabled)
      .map((t) => t.toolId),
  );
}

// The allowlist mcpToolToLangChain's per-thread result cache (chat-agent.ts,
// mcp-tool-cache.ts) consults before caching an MCP tool's result.
// category === 'mcp' is enforced here too, not just by the Tool Settings UI
// hiding the control elsewhere — defense in depth against a stray
// config.yaml edit enabling caching on a built-in tool, which has no
// enforcement wrapper (see docs/superpowers/specs/2026-11-13-mcp-tool-result-caching-design.md).
export function getCacheableToolIds(
  toolsConfig: Record<string, ToolEntry> = env.tools,
  store: ToolSettingsStore = getToolSettingsStore(),
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): Set<string> {
  return new Set(
    listResolvedToolSettings(toolsConfig, store, mcpDefaults)
      .filter((t) => t.category === 'mcp' && t.cacheable)
      .map((t) => t.toolId),
  );
}

// Never includes SUB_AGENT_HARD_EXCLUDED_IDS, regardless of config.yaml —
// enforced here at the source so no future call site can bind them by
// forgetting to re-filter.
export function getSubAgentToolIds(
  toolsConfig: Record<string, ToolEntry> = env.tools,
  store: ToolSettingsStore = getToolSettingsStore(),
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): Set<string> {
  return new Set(
    listResolvedToolSettings(toolsConfig, store, mcpDefaults)
      .filter(
        (t) => t.enabled && t.defaultInclude.subAgent && !SUB_AGENT_HARD_EXCLUDED_IDS.has(t.toolId),
      )
      .map((t) => t.toolId),
  );
}

export function getToolInstructions(
  toolId: string,
  toolsConfig: Record<string, ToolEntry> = env.tools,
): string {
  return getStoredToolEntry(toolId, toolsConfig)?.instructions ?? '';
}

// A display id (config.yaml key, e.g. playwright:browser_click) is what
// every tool-config.ts function above deals in, but what's actually bound
// to the model — a LangChain tool's real .name — is the boundName form
// (playwright__browser_click) for MCP tools, since tool-calling APIs reject
// colons. Converts every id in a Set to its matching bound form in one
// direction only (forward: colon -> double-underscore) — slugs are
// hyphen-only (slugifyServerName), so this is unambiguous; parsing a bound
// name back into (slug, toolName) is deliberately never relied on anywhere.
// Shared by tool-access.middleware.ts's filter and buildSubAgentAgent's.
export function toBoundMatchKeys(ids: Set<string>): Set<string> {
  const keys = new Set<string>();
  for (const id of ids) {
    const colonIdx = id.indexOf(':');
    keys.add(colonIdx === -1 ? id : `${id.slice(0, colonIdx)}__${id.slice(colonIdx + 1)}`);
  }
  return keys;
}

// Used only for the MCP-tool sub-agent bypass (chat-agent.ts's
// buildSubAgentAgent, issue #408) — getSubAgentToolIds() stops gating
// MCP-category tools at all, so this is the one remaining place an explicit
// `defaultInclude.subAgent: false` override for a specific MCP tool is
// checked. Built-in/wiki tools don't need this: they still go through
// getSubAgentToolIds() unchanged, which already honors the same override.
export function getExplicitlySubAgentExcludedIds(
  toolsConfig: Record<string, ToolEntry> = env.tools,
): Set<string> {
  return new Set(
    Object.entries(toolsConfig)
      .filter(([, entry]) => entry.defaultInclude?.subAgent === false)
      .map(([id]) => id),
  );
}

export interface DiscoverableMcpTool {
  toolId: string; // display id, colon form (e.g. "n8n:workflow_search")
  name: string;
  description: string;
}

// The live, keyword-searchable MCP catalog view search_mcp_tools reads —
// enabled rows only. A globally- or thread-disabled MCP tool is invisible to
// discovery, the same contract disabled tools already have everywhere else
// (issue #408).
export function listDiscoverableMcpTools(
  toolsConfig: Record<string, ToolEntry> = env.tools,
  store: ToolSettingsStore = getToolSettingsStore(),
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): DiscoverableMcpTool[] {
  return listResolvedToolSettings(toolsConfig, store, mcpDefaults)
    .filter((t) => t.category === 'mcp' && t.enabled)
    .map((t) => ({ toolId: t.toolId, name: t.name, description: t.description }));
}

// Validation view for use_mcp_tools — every MCP row, enabled or not, so a
// disabled tool can be told apart from one that never existed (issue #408).
export function listAllMcpToolRows(
  toolsConfig: Record<string, ToolEntry> = env.tools,
  store: ToolSettingsStore = getToolSettingsStore(),
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): { toolId: string; enabled: boolean }[] {
  return listResolvedToolSettings(toolsConfig, store, mcpDefaults)
    .filter((t) => t.category === 'mcp')
    .map((t) => ({ toolId: t.toolId, enabled: t.enabled }));
}
