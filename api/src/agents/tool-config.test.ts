import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { openDatabase, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import { bootToolSettingsStore, getToolSettingsStore } from '../services/tool-settings-store.js';
import { TOOL_CATALOG } from './tool-catalog.js';
import type { ToolEntry } from '../config/env.js';
import {
  resolveToolSettings,
  listResolvedToolSettings,
  getGlobalDefaultToolIds,
  getGloballyEnabledToolIds,
  getSubAgentToolIds,
  getCacheableToolIds,
  getToolInstructions,
  getExplicitlySubAgentExcludedIds,
  listDiscoverableMcpTools,
  listAllMcpToolRows,
} from './tool-config.js';

const MCP_BASE: Parameters<typeof resolveToolSettings>[0] = {
  toolId: 'n8n:workflow_search',
  name: 'workflow_search',
  description: 'd',
  category: 'mcp',
  alwaysOn: false,
  mcpServer: 'n8n',
  lastSeenAt: null,
  lastStatus: 'connected',
};

const ALWAYS_ON: Parameters<typeof resolveToolSettings>[0] = {
  toolId: 'wiki_search',
  name: 'Wiki Search',
  description: 'd',
  category: 'wiki',
  alwaysOn: true,
  mcpServer: null,
  lastSeenAt: null,
  lastStatus: null,
};

const REGULAR: Parameters<typeof resolveToolSettings>[0] = {
  toolId: 'web_fetch',
  name: 'Web Fetch',
  description: 'd',
  category: 'built-in',
  alwaysOn: false,
  mcpServer: null,
  lastSeenAt: null,
  lastStatus: null,
};

describe('agents/tool-config', () => {
  describe('resolveToolSettings() — pure, no store dependency', () => {
    it('defaults enabled/defaultInclude.chat/autonomous to true, subAgent to false, when nothing is stored', () => {
      // shell_exec, not REGULAR's web_fetch — web_fetch is itself a legacy
      // SUB_AGENT_TOOLS member (see the next test), so it would default
      // subAgent to true and defeat the point of this one.
      const resolved = resolveToolSettings({ ...REGULAR, toolId: 'shell_exec' }, {});
      expect(resolved.enabled).to.equal(true);
      expect(resolved.defaultInclude).to.deep.equal({
        chat: true,
        subAgent: false,
        autonomous: true,
      });
    });

    it('defaults defaultInclude.subAgent to true for a legacy SUB_AGENT_TOOLS member', () => {
      const resolved = resolveToolSettings({ ...REGULAR, toolId: 'wiki_orient' }, {});
      expect(resolved.defaultInclude.subAgent).to.equal(true);
    });

    it('forces enabled/chat/autonomous to true for an alwaysOn tool regardless of stored overrides, but respects a stored subAgent override', () => {
      // subAgent is deliberately exempt from the alwaysOn force — see
      // resolveToolSettings()'s own comment. wiki_search defaults subAgent
      // true (it's a legacy SUB_AGENT_TOOLS member), but an explicit stored
      // `false` here must still win, the same as it would for any tool.
      const toolsConfig: Record<string, ToolEntry> = {
        wiki_search: {
          enabled: false,
          defaultInclude: { chat: false, subAgent: false, autonomous: false },
        },
      };
      const resolved = resolveToolSettings(ALWAYS_ON, toolsConfig);
      expect(resolved.enabled).to.equal(true);
      expect(resolved.defaultInclude).to.deep.equal({
        chat: true,
        subAgent: false,
        autonomous: true,
      });
    });

    it('an alwaysOn tool not in the legacy SUB_AGENT_TOOLS list defaults subAgent to false even though chat/autonomous are forced true', () => {
      // wiki_create_page: alwaysOn (wiki tools can't be hidden from chat),
      // but a mutating tool the pre-redesign hardcoded allowlist never
      // exposed to a sub-agent. Nothing stored — this is the pure default.
      const resolved = resolveToolSettings(
        { ...ALWAYS_ON, toolId: 'wiki_create_page', name: 'Wiki Create Page' },
        {},
      );
      expect(resolved.defaultInclude).to.deep.equal({
        chat: true,
        subAgent: false,
        autonomous: true,
      });
    });

    it('applies a stored override on top of computed defaults', () => {
      const toolsConfig: Record<string, ToolEntry> = {
        web_fetch: { enabled: false, description: 'custom', instructions: 'be careful' },
      };
      const resolved = resolveToolSettings(REGULAR, toolsConfig);
      expect(resolved.enabled).to.equal(false);
      expect(resolved.description).to.equal('custom');
      expect(resolved.instructions).to.equal('be careful');
      // Untouched fields still fall back to computed defaults.
      expect(resolved.defaultInclude.chat).to.equal(true);
    });

    it('carries tool-specific extra fields through untouched', () => {
      const toolsConfig: Record<string, ToolEntry> = {
        web_fetch: { timeoutMs: 5000, respectRobotsTxt: false },
      };
      const resolved = resolveToolSettings(REGULAR, toolsConfig);
      expect(resolved['timeoutMs']).to.equal(5000);
      expect(resolved['respectRobotsTxt']).to.equal(false);
    });

    // Issue #408: an MCP-category tool defaults to NOT bound by chat, unlike
    // every other category (REGULAR's web_fetch, above, defaults chat:true).
    it('defaults defaultInclude.chat to false for an MCP-category tool when nothing is stored', () => {
      const resolved = resolveToolSettings(MCP_BASE, {});
      expect(resolved.defaultInclude.chat).to.equal(false);
      // enabled/autonomous are unaffected by the MCP-category carve-out.
      expect(resolved.enabled).to.equal(true);
      expect(resolved.defaultInclude.autonomous).to.equal(true);
    });

    it('a config.yaml override for an MCP-category tool still wins over the new false default', () => {
      const toolsConfig: Record<string, ToolEntry> = {
        'n8n:workflow_search': { defaultInclude: { chat: true } },
      };
      const resolved = resolveToolSettings(MCP_BASE, toolsConfig);
      expect(resolved.defaultInclude.chat).to.equal(true);
    });

    it('defaults cacheable to false and cacheTtlMs to null when nothing is stored', () => {
      const resolved = resolveToolSettings(MCP_BASE, {});
      expect(resolved.cacheable).to.equal(false);
      expect(resolved.cacheTtlMs).to.equal(null);
    });

    it('a stored cacheable/cacheTtlMs override wins, and both resolve as first-class fields, not extras', () => {
      const toolsConfig: Record<string, ToolEntry> = {
        'n8n:workflow_search': { cacheable: true, cacheTtlMs: 60000 },
      };
      const resolved = resolveToolSettings(MCP_BASE, toolsConfig);
      expect(resolved.cacheable).to.equal(true);
      expect(resolved.cacheTtlMs).to.equal(60000);
      // Regression guard: cacheable/cacheTtlMs must be excluded from
      // KNOWN_FIELDS' complement — if they weren't, they'd also show up
      // spread in via the extra-fields passthrough, which is harmless here
      // (same value either way) but would be a sign the KNOWN_FIELDS set
      // fell out of sync with the named fields above.
      expect(Object.keys(resolved)).to.include('cacheable');
      expect(Object.keys(resolved)).to.include('cacheTtlMs');
    });

    it('a stored cacheTtlMs: null explicitly clears any catalog-level expectation, same as unset', () => {
      const toolsConfig: Record<string, ToolEntry> = {
        'n8n:workflow_search': { cacheable: true, cacheTtlMs: null },
      };
      const resolved = resolveToolSettings(MCP_BASE, toolsConfig);
      expect(resolved.cacheTtlMs).to.equal(null);
    });

    describe('mcpToolDefaults — per-server fallback for enabled', () => {
      it('resolves disabled when the server default is off and the tool has no override [unit]', () => {
        const resolved = resolveToolSettings(MCP_BASE, {}, { n8n: { enabled: false } });
        expect(resolved.enabled).to.equal(false);
      });

      it('an explicit tools.<id>.enabled: true beats a server default of off [unit]', () => {
        const toolsConfig: Record<string, ToolEntry> = {
          'n8n:workflow_search': { enabled: true },
        };
        const resolved = resolveToolSettings(MCP_BASE, toolsConfig, { n8n: { enabled: false } });
        expect(resolved.enabled).to.equal(true);
      });

      it('an explicit tools.<id>.enabled: false beats a server default of on [unit]', () => {
        const toolsConfig: Record<string, ToolEntry> = {
          'n8n:workflow_search': { enabled: false },
        };
        const resolved = resolveToolSettings(MCP_BASE, toolsConfig, { n8n: { enabled: true } });
        expect(resolved.enabled).to.equal(false);
      });

      it('stays enabled when neither an override nor a server default exists [unit]', () => {
        const resolved = resolveToolSettings(MCP_BASE, {}, {});
        expect(resolved.enabled).to.equal(true);
      });

      it("ignores another server's default [unit]", () => {
        const resolved = resolveToolSettings(MCP_BASE, {}, { playwright: { enabled: false } });
        expect(resolved.enabled).to.equal(true);
      });

      it('does not apply a default for a slug that merely prefixes the tool server [unit]', () => {
        const hyphenated = { ...MCP_BASE, toolId: 'n8n-prod:workflow_search' };
        const resolved = resolveToolSettings(hyphenated, {}, { n8n: { enabled: false } });
        expect(resolved.enabled).to.equal(true);
      });

      it('never disables a built-in tool, even if a default is keyed to its id [unit]', () => {
        const resolved = resolveToolSettings(REGULAR, {}, { web_fetch: { enabled: false } });
        expect(resolved.enabled).to.equal(true);
      });

      it('never disables an alwaysOn tool [unit]', () => {
        const resolved = resolveToolSettings(ALWAYS_ON, {}, { wiki_search: { enabled: false } });
        expect(resolved.enabled).to.equal(true);
      });
    });
  });

  describe('getExplicitlySubAgentExcludedIds() (issue #408)', () => {
    it('returns an empty set when nothing is stored', () => {
      expect(getExplicitlySubAgentExcludedIds({})).to.deep.equal(new Set());
    });

    it('returns an empty set when a tool has an override that does not set subAgent to false', () => {
      const toolsConfig: Record<string, ToolEntry> = {
        'n8n:workflow_search': { defaultInclude: { subAgent: true } },
      };
      expect(getExplicitlySubAgentExcludedIds(toolsConfig)).to.deep.equal(new Set());
    });

    it('includes a tool id with an explicit defaultInclude.subAgent: false override', () => {
      const toolsConfig: Record<string, ToolEntry> = {
        'n8n:workflow_delete': { defaultInclude: { subAgent: false } },
      };
      expect(getExplicitlySubAgentExcludedIds(toolsConfig)).to.deep.equal(
        new Set(['n8n:workflow_delete']),
      );
    });
  });

  describe('store-backed queries (real SQLite for the MCP half)', () => {
    let db: SqliteDatabase;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'tool-config-test-'));
      db = openDatabase(join(dir, 'test.db'));
      bootToolSettingsStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    // Regression test: production always calls seedCatalogDefaults() at
    // boot (see index.ts), which inserts an identity row per catalog tool
    // into the SAME tool_settings table store.list() reads from. Without
    // filtering those rows out, listResolvedToolSettings() mapped every one
    // of them through mcpDefaultsFor() (which hardcodes category: 'mcp'),
    // producing a second, fake "MCP" entry for every built-in/wiki/
    // skill-gated tool — the bug a user reported seeing as double rows in
    // Settings > Tools ("Ask User" listed as both Built-in and MCP).
    it('does not duplicate a catalog tool as a fake MCP row when seedCatalogDefaults() has run', () => {
      getToolSettingsStore().seedCatalogDefaults(TOOL_CATALOG);
      const items = listResolvedToolSettings({});
      const askUserRows = items.filter((t) => t.toolId === 'ask_user');
      expect(askUserRows).to.have.length(1);
      expect(askUserRows[0]?.category).to.equal('built-in');
      expect(items.filter((t) => t.category === 'mcp')).to.have.length(0);
    });

    it('listResolvedToolSettings() merges catalog defaults with an MCP discovery row', () => {
      getToolSettingsStore().recordMcpDiscoveryResult(
        [
          {
            toolId: 'playwright:browser_click',
            name: 'browser_click',
            description: 'd',
            mcpServer: 'playwright',
          },
        ],
        new Map([['playwright', 'connected']]),
      );
      const items = listResolvedToolSettings({});
      const mcpItem = items.find((t) => t.toolId === 'playwright:browser_click');
      expect(mcpItem).to.not.equal(undefined);
      expect(mcpItem!.category).to.equal('mcp');
      expect(mcpItem!.mcpServer).to.equal('playwright');
      expect(mcpItem!.enabled).to.equal(true);
    });

    it('a tool discovered on a default-off server is hidden from MCP discovery until opted in [orchestration]', () => {
      const store = getToolSettingsStore();
      store.recordMcpDiscoveryResult(
        [
          {
            toolId: 'playwright:browser_click',
            name: 'browser_click',
            description: 'd',
            mcpServer: 'playwright',
          },
          {
            toolId: 'playwright:browser_type',
            name: 'browser_type',
            description: 'd',
            mcpServer: 'playwright',
          },
        ],
        new Map([['playwright', 'connected']]),
      );
      const serverOff = { playwright: { enabled: false } };

      expect(listDiscoverableMcpTools({}, store, serverOff)).to.deep.equal([]);
      expect(
        getGloballyEnabledToolIds({}, store, serverOff).has('playwright:browser_click'),
      ).to.equal(false);

      const optedIn: Record<string, ToolEntry> = { 'playwright:browser_click': { enabled: true } };
      expect(
        listDiscoverableMcpTools(optedIn, store, serverOff).map((t) => t.toolId),
      ).to.deep.equal(['playwright:browser_click']);
    });

    it('getGlobalDefaultToolIds()/getGloballyEnabledToolIds() reflect config.yaml overrides', () => {
      getToolSettingsStore().recordMcpDiscoveryResult(
        [
          {
            toolId: 'playwright:browser_click',
            name: 'browser_click',
            description: 'd',
            mcpServer: 'playwright',
          },
        ],
        new Map([['playwright', 'connected']]),
      );
      const toolsConfig: Record<string, ToolEntry> = {
        'playwright:browser_click': { defaultInclude: { chat: false } },
      };
      expect(getGloballyEnabledToolIds(toolsConfig).has('playwright:browser_click')).to.equal(true);
      expect(getGlobalDefaultToolIds(toolsConfig).has('playwright:browser_click')).to.equal(false);
    });

    it('getSubAgentToolIds() never includes ask_user/spawn_sub_agent even when forced on', () => {
      const toolsConfig: Record<string, ToolEntry> = {
        ask_user: { defaultInclude: { subAgent: true } },
        spawn_sub_agent: { defaultInclude: { subAgent: true } },
      };
      const ids = getSubAgentToolIds(toolsConfig);
      expect(ids.has('ask_user')).to.equal(false);
      expect(ids.has('spawn_sub_agent')).to.equal(false);
    });

    it('getSubAgentToolIds() includes a tool explicitly opted in', () => {
      getToolSettingsStore().recordMcpDiscoveryResult(
        [
          {
            toolId: 'playwright:browser_click',
            name: 'browser_click',
            description: 'd',
            mcpServer: 'playwright',
          },
        ],
        new Map([['playwright', 'connected']]),
      );
      const toolsConfig: Record<string, ToolEntry> = {
        'playwright:browser_click': { defaultInclude: { subAgent: true } },
      };
      expect(getSubAgentToolIds(toolsConfig).has('playwright:browser_click')).to.equal(true);
    });

    it('getCacheableToolIds() includes only MCP-category tools with cacheable: true stored', () => {
      getToolSettingsStore().recordMcpDiscoveryResult(
        [
          {
            toolId: 'playwright:browser_click',
            name: 'browser_click',
            description: 'd',
            mcpServer: 'playwright',
          },
          {
            toolId: 'n8n:get_workflow_details',
            name: 'get_workflow_details',
            description: 'd',
            mcpServer: 'n8n',
          },
        ],
        new Map([
          ['playwright', 'connected'],
          ['n8n', 'connected'],
        ]),
      );
      const toolsConfig: Record<string, ToolEntry> = {
        'playwright:browser_click': { cacheable: true },
      };
      const ids = getCacheableToolIds(toolsConfig);
      expect(ids.has('playwright:browser_click')).to.equal(true);
      expect(ids.has('n8n:get_workflow_details')).to.equal(false);
    });

    it('getCacheableToolIds() excludes a non-MCP tool even if cacheable: true is hand-set in config.yaml', () => {
      getToolSettingsStore().seedCatalogDefaults(TOOL_CATALOG);
      const toolsConfig: Record<string, ToolEntry> = {
        web_fetch: { cacheable: true },
      };
      const ids = getCacheableToolIds(toolsConfig);
      expect(ids.has('web_fetch')).to.equal(false);
    });

    // Reproduces the exact SUB_AGENT_TOOLS membership this file's
    // pre-redesign hardcoded array had — the migration-behavior-preserving
    // guarantee (design §3): an unedited config.yaml must not change any
    // existing sub-agent run's tool set.
    it('reproduces the legacy SUB_AGENT_TOOLS membership by default (unedited config.yaml)', () => {
      const ids = getSubAgentToolIds({});
      const expectedIncluded = [
        'wiki_search',
        'wiki_read_page',
        'wiki_locate',
        'wiki_orient',
        'wiki_lint',
        'web_fetch',
        'get_tool_key',
        'rlm_query',
        'search_skills',
        // Added deliberately so a sub-agent can load a skill it found and
        // use that skill's references/scripts — see tool-config.ts's own
        // comment on LEGACY_SUB_AGENT_TOOL_IDS.
        'use_skill',
        'read_skill_reference',
        'run_skill_script',
        'search_conversation',
        // Postdates the legacy snapshot but added deliberately, for
        // symmetry with search_conversation — see tool-config.ts's own
        // comment on LEGACY_SUB_AGENT_TOOL_IDS.
        'search_threads',
        // Deliberately added to the legacy set for issue #408 — see
        // tool-config.ts's own comment on LEGACY_SUB_AGENT_TOOL_IDS.
        'search_mcp_tools',
        'use_mcp_tools',
      ];
      for (const id of expectedIncluded) {
        expect(ids.has(id), `expected getSubAgentToolIds() to include ${id}`).to.equal(true);
      }
      // complete_task is deliberately not checked here — it's an alwaysOn
      // catalog tool, so getSubAgentToolIds() legitimately includes it (same
      // as every other context); buildSubAgentAgent adds it explicitly via
      // makeCompleteTaskTool() regardless, so this has no effect on runtime
      // behavior either way.
      const expectedExcluded = [
        'ask_user',
        'shell_exec',
        'spawn_sub_agent',
        'upload_image',
        'wiki_create_page',
        'wiki_update_page',
        'wiki_add_cross_link',
        'wiki_rebaseline_source',
        'wiki_register_domain',
        'create_workspace',
        'create_project',
        // A new catalog entry, not in the legacy SUB_AGENT_TOOLS list, so it
        // defaults subAgent:false the same way shell_exec/ask_user do — a
        // bounded, read-only sub-agent run has no business queuing further
        // autonomous work. See chat-agent.ts's buildWorkspaceScopedTools().
        'create_tasks',
      ];
      for (const id of expectedExcluded) {
        expect(ids.has(id), `expected getSubAgentToolIds() to exclude ${id}`).to.equal(false);
      }
    });

    describe('listDiscoverableMcpTools() / listAllMcpToolRows() (issue #408)', () => {
      beforeEach(() => {
        getToolSettingsStore().recordMcpDiscoveryResult(
          [
            {
              toolId: 'n8n:workflow_search',
              name: 'workflow_search',
              description: 'Search workflows',
              mcpServer: 'n8n',
            },
            {
              toolId: 'n8n:workflow_delete',
              name: 'workflow_delete',
              description: 'Delete a workflow',
              mcpServer: 'n8n',
            },
          ],
          new Map([['n8n', 'connected']]),
        );
      });

      it('listDiscoverableMcpTools() includes an enabled MCP tool, with only toolId/name/description', () => {
        const results = listDiscoverableMcpTools({});
        const entry = results.find((t) => t.toolId === 'n8n:workflow_search');
        expect(entry).to.deep.equal({
          toolId: 'n8n:workflow_search',
          name: 'workflow_search',
          description: 'Search workflows',
        });
      });

      it('listDiscoverableMcpTools() excludes a tool explicitly disabled via config.yaml', () => {
        const toolsConfig: Record<string, ToolEntry> = {
          'n8n:workflow_delete': { enabled: false },
        };
        const results = listDiscoverableMcpTools(toolsConfig);
        expect(results.map((t) => t.toolId)).to.not.include('n8n:workflow_delete');
      });

      it('listDiscoverableMcpTools() never includes a non-MCP catalog tool', () => {
        getToolSettingsStore().seedCatalogDefaults(TOOL_CATALOG);
        const results = listDiscoverableMcpTools({});
        expect(results.map((t) => t.toolId)).to.not.include('web_fetch');
      });

      it('listAllMcpToolRows() includes a disabled tool (unlike listDiscoverableMcpTools()), so it can be told apart from a nonexistent one', () => {
        const toolsConfig: Record<string, ToolEntry> = {
          'n8n:workflow_delete': { enabled: false },
        };
        const rows = listAllMcpToolRows(toolsConfig);
        expect(rows).to.deep.include({ toolId: 'n8n:workflow_delete', enabled: false });
        expect(rows).to.deep.include({ toolId: 'n8n:workflow_search', enabled: true });
      });
    });
  });

  describe('getToolInstructions()', () => {
    it('returns empty string when unset', () => {
      expect(getToolInstructions('web_fetch', {})).to.equal('');
    });

    it('returns the stored instructions text', () => {
      const toolsConfig: Record<string, ToolEntry> = { web_fetch: { instructions: 'be careful' } };
      expect(getToolInstructions('web_fetch', toolsConfig)).to.equal('be careful');
    });
  });
});

describe('agents/tool-config MCP resource and prompt tools', () => {
  it('are enabled by default for chat, sub-agents and task runs [unit]', () => {
    const ids = ['list_mcp_resources', 'read_mcp_resource', 'list_mcp_prompts', 'get_mcp_prompt'];
    for (const toolId of ids) {
      const item = resolveToolSettings(
        {
          toolId,
          name: toolId,
          description: toolId,
          category: 'built-in',
          alwaysOn: false,
          mcpServer: null,
          lastSeenAt: null,
          lastStatus: null,
        },
        {},
        {},
      );
      expect(item.enabled, toolId).to.equal(true);
      expect(item.defaultInclude, toolId).to.deep.equal({
        chat: true,
        subAgent: true,
        autonomous: true,
      });
    }
  });
});
