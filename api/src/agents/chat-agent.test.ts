import { describe, it, beforeEach } from 'mocha';
import { expect } from 'chai';
import { z } from 'zod';
import { HumanMessage, AIMessage, SystemMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import {
  mcpToolToLangChain,
  invalidateChatAgent,
  invalidateWorkspaceChatAgent,
  buildWikiWriteTools,
  buildWikiDeleteTools,
  estimateToolsTokens,
  createContextWindowMiddleware,
  STATIC_CHAT_TOOLS,
  WAKEUP_TOOLS,
  buildSubAgentToolCandidates,
  buildSubAgentMiddleware,
  resolveSubAgentTools,
  buildWorkspaceScopedTools,
  buildTaskVisibilityTools,
  buildFileConflictTools,
  buildTaskRecurrenceTools,
  buildWorkspaceContextBlock,
  type WorkspaceChatContext,
} from './chat-agent.js';
import { formatRunTime } from './task-context.js';
import { env, configManager } from '../config/env.js';
import { logger } from '../config/logger.js';
import type { Task, TriggerType } from '../services/workspace-store.js';
import type { RegisteredTool } from '@tkottke90/tools-manager';
import { makeMcpTool } from '@/tests/fixtures/registered-tool.fixture.js';
import { getToolContent } from '../services/tool-content-store.js';
import { STUB_THRESHOLD_CHARS } from './tools/tool-stub.js';

// Monkey-patches one logger method to record calls while forwarding to the
// real implementation — no mocking library needed (this repo uses mocha +
// chai only). Mirrors the identical helper in after-agent.test.ts. Always
// call restore() in a finally block.
function captureLogCalls(method: 'warn' | 'debug') {
  const spy = logger as unknown as Record<string, (msg: string, meta?: unknown) => void>;
  const original = spy[method].bind(logger);
  const calls: Array<{ message: string; meta: unknown }> = [];
  spy[method] = (message: string, meta?: unknown) => {
    calls.push({ message, meta });
    original(message, meta);
  };
  return {
    calls,
    restore: () => {
      spy[method] = original;
    },
  };
}

// A real StructuredTool (via tool()) with a Zod schema and a description of
// a controllable size — mirrors how every tool this app actually binds is
// built (e.g. wiki-search.tool.ts's WikiSearchSchema), so estimateToolsTokens
// exercises the real toJsonSchema conversion path, not a hand-rolled stand-in.
function makeFakeTool(name: string, descriptionLength = 20) {
  return tool(async () => 'ok', {
    name,
    description: 'x'.repeat(descriptionLength),
    schema: z.object({ query: z.string().describe('a query parameter') }),
  });
}

// A tool whose .schema throws on any property access, forcing
// estimateToolsTokens' per-tool try/catch fallback path regardless of which
// internal probe toJsonSchema happens to use to detect a schema's shape.
function makePoisonTool(name: string) {
  return {
    name,
    description: 'poison',
    schema: new Proxy(
      {},
      {
        get(): never {
          throw new Error('schema access boom');
        },
      },
    ),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe('agents/chat-agent', () => {
  describe('workspace-scoped tool visibility (create_tasks)', () => {
    it('buildWorkspaceScopedTools() includes create_tasks', () => {
      expect(buildWorkspaceScopedTools().some((t) => t.name === 'create_tasks')).to.equal(true);
    });

    it('STATIC_CHAT_TOOLS (bound in plain chat) never includes create_tasks', () => {
      expect(STATIC_CHAT_TOOLS.map((t) => t.name)).to.not.include('create_tasks');
    });

    it('keeps wake-up tools out of STATIC_CHAT_TOOLS, which task and sub-agent runs also bind [unit]', () => {
      // A task run settles when its turn ends — a wake-up would have nothing
      // to resume (agent-wait design D3).
      const shared = STATIC_CHAT_TOOLS.map((t) => t.name);
      expect(shared).to.not.include('schedule_wakeup');
      expect(shared).to.not.include('cancel_wakeup');
      expect(WAKEUP_TOOLS.map((t) => t.name)).to.deep.equal(['schedule_wakeup', 'cancel_wakeup']);
    });
  });

  describe('get_tool_key binding (workspace-gated schema) [unit]', () => {
    it('STATIC_CHAT_TOOLS no longer includes get_tool_key — it is bound per-agent via makeGetToolKeyTool() instead', () => {
      expect(STATIC_CHAT_TOOLS.map((t) => t.name)).to.not.include('get_tool_key');
    });

    it('buildSubAgentToolCandidates() still includes get_tool_key, so sub-agents do not silently lose it', () => {
      const task = { id: 'task-1', workspaceId: undefined } as Task;
      const candidates = buildSubAgentToolCandidates(task, undefined, []);
      expect(candidates.map((t) => t.name)).to.include('get_tool_key');
    });
  });

  describe('use_skill wiring in sub-agents [unit]', () => {
    it('buildSubAgentToolCandidates() includes use_skill and the Skill-Scoped Tools it unlocks', () => {
      const task = { id: 'task-1', workspaceId: undefined } as Task;
      const names = buildSubAgentToolCandidates(task, undefined, []).map((t) => t.name);
      expect(names).to.include.members(['use_skill', 'read_skill_reference', 'run_skill_script']);
    });

    // Without a middleware declaring the activeSkill state channel, use_skill's
    // Command would write to a channel the sub-agent graph doesn't have.
    it('buildSubAgentMiddleware() carries the Active Skill state channel and skill gating', () => {
      const middleware = buildSubAgentMiddleware({ recursionLimit: 25, hasDelivered: () => false });
      expect(middleware.map((m) => m.name)).to.include.members([
        'SkillGatedToolsMiddleware',
        'SkillScopedToolsMiddleware',
        'SkillGatedMcpToolsMiddleware',
      ]);
    });
  });

  describe('buildSubAgentMiddleware (issue #411, ADR-0063) [unit]', () => {
    // Direct, live-provider-free proof that a Sub-Agent Task's Run never
    // triggers AfterAgent — buildSubAgentAgent() itself has no
    // injectable-provider seam (see its own header comment), so this
    // middleware-array construction is extracted specifically to make this
    // assertable without constructing a real agent.
    it('repairs a Leaked Tool Call only after every middleware that filters the bound tool set (#479)', () => {
      const names = buildSubAgentMiddleware({ recursionLimit: 25, hasDelivered: () => false }).map(
        (m) => m.name,
      );
      const leaked = names.indexOf('LeakedToolCallMiddleware');
      expect(leaked, 'sub-agents are repaired too').to.be.greaterThan(-1);
      for (const filter of [
        'ToolAccessMiddleware',
        'McpToolDiscoveryMiddleware',
        'SkillGatedMcpToolsMiddleware',
      ]) {
        expect(leaked, `must come after ${filter}, which shapes request.tools`).to.be.greaterThan(
          names.indexOf(filter),
        );
      }
    });

    it('does not include AfterAgentMiddleware', () => {
      const middleware = buildSubAgentMiddleware({ recursionLimit: 25, hasDelivered: () => false });
      expect(middleware.map((m) => m.name)).to.not.include('AfterAgentMiddleware');
    });

    it('still includes every other middleware a sub-agent run needs', () => {
      const middleware = buildSubAgentMiddleware({ recursionLimit: 25, hasDelivered: () => false });
      expect(middleware.map((m) => m.name)).to.include.members([
        'ContentBlockSanitizerMiddleware',
        'RecursionGuardMiddleware',
        'HistoryCompactionMiddleware',
        'ContextWindowMiddleware',
        'ToolAccessMiddleware',
        'McpToolDiscoveryMiddleware',
        'AmbientContextMiddleware',
        'ToolErrorRecoveryMiddleware',
      ]);
    });

    // Issue #408: added without requiring a `mcpTools` option, so existing
    // call sites that don't care about MCP tools (or construct the
    // middleware array before any are loaded) need no change.
    it('includes McpToolDiscoveryMiddleware even when mcpTools is omitted', () => {
      const middleware = buildSubAgentMiddleware({ recursionLimit: 25, hasDelivered: () => false });
      expect(middleware.map((m) => m.name)).to.include('McpToolDiscoveryMiddleware');
    });
  });

  // Issue #408: MCP tools bypass getSubAgentToolIds()'s allowedBoundNames
  // check entirely — this is the pure filter buildSubAgentAgent applies,
  // extracted for direct unit testing without a live provider.
  describe('resolveSubAgentTools() (issue #408) [unit]', () => {
    const candidatePool = [
      { name: 'web_fetch' },
      { name: 'n8n__workflow_search' },
      { name: 'n8n__workflow_delete' },
    ];
    const mcpTools = [{ name: 'n8n__workflow_search' }, { name: 'n8n__workflow_delete' }];

    it('excludes a built-in tool not present in allowedBoundNames', () => {
      const tools = resolveSubAgentTools(candidatePool, mcpTools, new Set(), new Set());
      expect(tools.map((t) => t.name)).to.not.include('web_fetch');
    });

    it('includes a built-in tool present in allowedBoundNames', () => {
      const tools = resolveSubAgentTools(
        candidatePool,
        mcpTools,
        new Set(['web_fetch']),
        new Set(),
      );
      expect(tools.map((t) => t.name)).to.include('web_fetch');
    });

    it('includes an MCP tool with no override, even though it is absent from allowedBoundNames', () => {
      const tools = resolveSubAgentTools(candidatePool, mcpTools, new Set(), new Set());
      expect(tools.map((t) => t.name)).to.include('n8n__workflow_search');
    });

    it('excludes an MCP tool with an explicit defaultInclude.subAgent: false override', () => {
      const tools = resolveSubAgentTools(
        candidatePool,
        mcpTools,
        new Set(),
        new Set(['n8n__workflow_delete']),
      );
      expect(tools.map((t) => t.name)).to.include('n8n__workflow_search');
      expect(tools.map((t) => t.name)).to.not.include('n8n__workflow_delete');
    });
  });

  describe('task-visibility tool binding (list_tasks, get_task_outcome, read_workspace_task_run)', () => {
    it('buildTaskVisibilityTools() includes all three tools', () => {
      const names = buildTaskVisibilityTools().map((t) => t.name);
      expect(names).to.include('list_tasks');
      expect(names).to.include('get_task_outcome');
      expect(names).to.include('read_workspace_task_run');
    });

    it('STATIC_CHAT_TOOLS (bound in plain chat and task runs) never includes any of them', () => {
      // Workspace-chat-only, same reasoning as propose_file_merge below — a
      // task run already has its own narrowly-scoped read_task_run, and
      // plain chat has no workspace to list tasks for.
      const shared = STATIC_CHAT_TOOLS.map((t) => t.name);
      expect(shared).to.not.include('list_tasks');
      expect(shared).to.not.include('get_task_outcome');
      expect(shared).to.not.include('read_workspace_task_run');
    });

    it('buildWorkspaceScopedTools() (also bound in buildTaskAgent) never includes any of them', () => {
      const names = buildWorkspaceScopedTools().map((t) => t.name);
      expect(names).to.not.include('list_tasks');
      expect(names).to.not.include('get_task_outcome');
      expect(names).to.not.include('read_workspace_task_run');
    });
  });

  describe('file-conflict tool visibility (propose_file_merge)', () => {
    it('buildFileConflictTools() includes propose_file_merge', () => {
      expect(buildFileConflictTools().some((t) => t.name === 'propose_file_merge')).to.equal(true);
    });

    it('STATIC_CHAT_TOOLS (bound in plain chat and task runs) never includes propose_file_merge', () => {
      // File tabs are a workspace-chat-only UI concept — propose_file_merge
      // is bound only via buildFileConflictTools() inside
      // buildWorkspaceChatAgent, never in STATIC_CHAT_TOOLS (which plain
      // chat and buildTaskAgent both bind from).
      expect(STATIC_CHAT_TOOLS.map((t) => t.name)).to.not.include('propose_file_merge');
    });

    it('buildWorkspaceScopedTools() (also bound in buildTaskAgent) never includes propose_file_merge', () => {
      expect(buildWorkspaceScopedTools().map((t) => t.name)).to.not.include('propose_file_merge');
    });
  });

  describe('recurrence tool binding (disable_recurrence)', () => {
    it('buildTaskRecurrenceTools() includes disable_recurrence for a cron_repeat task', () => {
      const task = { id: 'task-1', triggerType: 'cron_repeat' } as Task;
      expect(buildTaskRecurrenceTools(task).map((t) => t.name)).to.deep.equal([
        'disable_recurrence',
      ]);
    });

    it('buildTaskRecurrenceTools() is empty for every other trigger type', () => {
      const others: TriggerType[] = ['manual', 'chat', 'cron_once', 'webhook'];
      for (const triggerType of others) {
        const task = { id: 'task-1', triggerType } as Task;
        expect(buildTaskRecurrenceTools(task), `triggerType ${triggerType}`).to.deep.equal([]);
      }
    });
  });

  describe('mcpToolToLangChain()', () => {
    // No tool in this describe block (other than the dedicated "result
    // caching" sub-block below) is configured cacheable — an empty map
    // means cacheTtlByBoundName.get(t.boundName) is always undefined, so
    // every test here exercises the exact non-cacheable path that existed
    // before this feature, unchanged.
    const NOT_CACHEABLE = new Map<string, number>();

    it('preserves the tool name', () => {
      const lc = mcpToolToLangChain(makeMcpTool({ name: 'my_tool' }), NOT_CACHEABLE);
      expect(lc.name).to.equal('my_tool');
    });

    it('binds by boundName, not bare name, when they differ (server-qualified MCP tool ids)', () => {
      const lc = mcpToolToLangChain(
        makeMcpTool({ name: 'browser_click', boundName: 'playwright__browser_click' }),
        NOT_CACHEABLE,
      );
      expect(lc.name).to.equal('playwright__browser_click');
    });

    it('preserves the tool description', () => {
      const lc = mcpToolToLangChain(
        makeMcpTool({ description: 'does something useful' }),
        NOT_CACHEABLE,
      );
      expect(lc.description).to.equal('does something useful');
    });

    it('passes string results through unchanged', async () => {
      const lc = mcpToolToLangChain(
        makeMcpTool({ execute: async () => 'hello from mcp' }),
        NOT_CACHEABLE,
      );
      const result = await lc.invoke({});
      expect(result).to.equal('hello from mcp');
    });

    it('JSON-stringifies object results', async () => {
      const payload = { status: 'ok', count: 3 };
      const lc = mcpToolToLangChain(makeMcpTool({ execute: async () => payload }), NOT_CACHEABLE);
      const result = await lc.invoke({});
      expect(result).to.equal(JSON.stringify(payload));
    });

    it('JSON-stringifies array results', async () => {
      const payload = [1, 2, 3];
      const lc = mcpToolToLangChain(makeMcpTool({ execute: async () => payload }), NOT_CACHEABLE);
      const result = await lc.invoke({});
      expect(result).to.equal(JSON.stringify(payload));
    });

    it('passes the invocation arguments through to execute', async () => {
      let captured: Record<string, unknown> = {};
      const lc = mcpToolToLangChain(
        makeMcpTool({
          parameters: z.object({ x: z.string() }) as unknown as RegisteredTool['parameters'],
          execute: async (args) => {
            captured = args;
            return 'ok';
          },
        }),
        NOT_CACHEABLE,
      );
      await lc.invoke({ x: 'hello' });
      expect(captured).to.deep.equal({ x: 'hello' });
    });

    it('stubs a result over STUB_THRESHOLD_CHARS, offloading it the same way web_fetch does', async () => {
      const bigResult = 'x'.repeat(STUB_THRESHOLD_CHARS + 1);
      const lc = mcpToolToLangChain(
        makeMcpTool({ boundName: 'gateway__big_fetch', execute: async () => bigResult }),
        NOT_CACHEABLE,
      );

      const result = (await lc.invoke(
        {},
        { configurable: { thread_id: 'mcp-stub-thread' } },
      )) as string;

      expect(result).to.include('CONTENT OFFLOADED');
      expect(result.length).to.be.lessThan(bigResult.length);
      const keyMatch = result.match(/^key:\s*(\S+)/m);
      expect(keyMatch, 'stub should advertise a toolKey').to.not.equal(null);
      expect(getToolContent('mcp-stub-thread', keyMatch![1]!)).to.equal(bigResult);
    });

    it('passes a result at or under STUB_THRESHOLD_CHARS through unchanged', async () => {
      const smallResult = 'x'.repeat(STUB_THRESHOLD_CHARS);
      const lc = mcpToolToLangChain(
        makeMcpTool({ execute: async () => smallResult }),
        NOT_CACHEABLE,
      );

      const result = await lc.invoke({}, { configurable: { thread_id: 'mcp-stub-thread-2' } });

      expect(result).to.equal(smallResult);
    });

    it('passes a large result through unchanged when no thread_id is available', async () => {
      const bigResult = 'x'.repeat(STUB_THRESHOLD_CHARS + 1);
      const lc = mcpToolToLangChain(makeMcpTool({ execute: async () => bigResult }), NOT_CACHEABLE);

      const result = await lc.invoke({});

      expect(result).to.equal(bigResult);
    });

    it('passes a large result through unchanged when mcpToolStub.enabled is false', async () => {
      const bigResult = 'x'.repeat(STUB_THRESHOLD_CHARS + 1);
      const lc = mcpToolToLangChain(makeMcpTool({ execute: async () => bigResult }), NOT_CACHEABLE);
      configManager.set('chat', { mcpToolStub: { enabled: false } });

      try {
        const result = await lc.invoke({}, { configurable: { thread_id: 'mcp-stub-thread-3' } });
        expect(result).to.equal(bigResult);
      } finally {
        configManager.set('chat', {});
      }
    });

    describe('result caching (mcp-tool-cache design)', () => {
      afterEach(() => {
        configManager.set('chat', {});
      });

      it('a cache hit skips t.execute and returns a message pointing at the existing result', async () => {
        let callCount = 0;
        const cacheable = new Map([['n8n__get_workflow_details', 60000]]);
        const lc = mcpToolToLangChain(
          makeMcpTool({
            boundName: 'n8n__get_workflow_details',
            parameters: z.object({
              workflowId: z.string(),
            }) as unknown as RegisteredTool['parameters'],
            execute: async () => {
              callCount++;
              return 'the workflow json';
            },
          }),
          cacheable,
        );
        const config = { configurable: { thread_id: 'mcp-cache-hit-thread' } };
        const first = await lc.invoke({ workflowId: 'abc' }, config);
        const second = await lc.invoke({ workflowId: 'abc' }, config);

        expect(callCount).to.equal(1);
        expect(first).to.equal('the workflow json');
        expect(second).to.not.equal('the workflow json');
        expect(second).to.include('Already have this result');
      });

      it('a cache miss (different args) calls t.execute again', async () => {
        let callCount = 0;
        const cacheable = new Map([['n8n__get_workflow_details', 60000]]);
        const lc = mcpToolToLangChain(
          makeMcpTool({
            boundName: 'n8n__get_workflow_details',
            parameters: z.object({
              workflowId: z.string(),
            }) as unknown as RegisteredTool['parameters'],
            execute: async () => {
              callCount++;
              return 'the workflow json';
            },
          }),
          cacheable,
        );
        const config = { configurable: { thread_id: 'mcp-cache-miss-thread' } };
        await lc.invoke({ workflowId: 'abc' }, config);
        await lc.invoke({ workflowId: 'xyz' }, config);

        expect(callCount).to.equal(2);
      });

      it('forceRefresh: true bypasses a fresh cache hit and calls t.execute again', async () => {
        let callCount = 0;
        const cacheable = new Map([['n8n__get_workflow_details', 60000]]);
        const lc = mcpToolToLangChain(
          makeMcpTool({
            boundName: 'n8n__get_workflow_details',
            parameters: z.object({
              workflowId: z.string(),
            }) as unknown as RegisteredTool['parameters'],
            execute: async () => {
              callCount++;
              return 'the workflow json';
            },
          }),
          cacheable,
        );
        const config = { configurable: { thread_id: 'mcp-cache-force-thread' } };
        await lc.invoke({ workflowId: 'abc' }, config);
        await lc.invoke({ workflowId: 'abc', forceRefresh: true }, config);

        expect(callCount).to.equal(2);
      });

      it('a TTL-expired entry is treated as a miss', async () => {
        let callCount = 0;
        const cacheable = new Map([['n8n__get_workflow_details', 10]]); // 10ms TTL
        const lc = mcpToolToLangChain(
          makeMcpTool({
            boundName: 'n8n__get_workflow_details',
            parameters: z.object({
              workflowId: z.string(),
            }) as unknown as RegisteredTool['parameters'],
            execute: async () => {
              callCount++;
              return 'the workflow json';
            },
          }),
          cacheable,
        );
        const config = { configurable: { thread_id: 'mcp-cache-ttl-thread' } };
        await lc.invoke({ workflowId: 'abc' }, config);
        await new Promise((resolve) => setTimeout(resolve, 25));
        await lc.invoke({ workflowId: 'abc' }, config);

        expect(callCount).to.equal(2);
      });

      it('degrades gracefully (executes, does not cache) when the configured tool has no extendable schema', async () => {
        let callCount = 0;
        // A non-ZodObject top-level schema — nothing with .extend() — but
        // still one {} validates against, so invoking with {} below
        // exercises the degrade path itself rather than failing on Zod
        // input validation before the handler even runs (z.string() would
        // reject {} as not a string, which isn't what this test is about).
        const cacheable = new Map([['weird_schema_tool', 60000]]);
        const lc = mcpToolToLangChain(
          makeMcpTool({
            boundName: 'weird_schema_tool',
            parameters: z.record(
              z.string(),
              z.unknown(),
            ) as unknown as RegisteredTool['parameters'],
            execute: async () => {
              callCount++;
              return 'result';
            },
          }),
          cacheable,
        );
        const config = { configurable: { thread_id: 'mcp-cache-degrade-thread' } };
        await lc.invoke({}, config);
        await lc.invoke({}, config);

        expect(callCount).to.equal(2); // never cached — both calls hit execute
      });

      it('does not cache across threads — a hit in one thread is a miss in another', async () => {
        let callCount = 0;
        const cacheable = new Map([['n8n__get_workflow_details', 60000]]);
        const lc = mcpToolToLangChain(
          makeMcpTool({
            boundName: 'n8n__get_workflow_details',
            parameters: z.object({
              workflowId: z.string(),
            }) as unknown as RegisteredTool['parameters'],
            execute: async () => {
              callCount++;
              return 'the workflow json';
            },
          }),
          cacheable,
        );
        await lc.invoke(
          { workflowId: 'abc' },
          { configurable: { thread_id: 'mcp-cache-thread-a' } },
        );
        await lc.invoke(
          { workflowId: 'abc' },
          { configurable: { thread_id: 'mcp-cache-thread-b' } },
        );

        expect(callCount).to.equal(2);
      });

      it('skips caching entirely (always executes) when mcpToolCache.enabled is false', async () => {
        let callCount = 0;
        const cacheable = new Map([['n8n__get_workflow_details', 60000]]);
        const lc = mcpToolToLangChain(
          makeMcpTool({
            boundName: 'n8n__get_workflow_details',
            parameters: z.object({
              workflowId: z.string(),
            }) as unknown as RegisteredTool['parameters'],
            execute: async () => {
              callCount++;
              return 'the workflow json';
            },
          }),
          cacheable,
        );
        configManager.set('chat', { mcpToolCache: { enabled: false } });
        const config = { configurable: { thread_id: 'mcp-cache-disabled-thread' } };
        await lc.invoke({ workflowId: 'abc' }, config);
        await lc.invoke({ workflowId: 'abc' }, config);

        expect(callCount).to.equal(2);
      });
    });
  });

  describe('invalidateChatAgent()', () => {
    beforeEach(() => {
      // Ensure no cached agent from a previous test leaks into this suite
      invalidateChatAgent();
    });

    it('does not throw when no agent is cached', () => {
      expect(() => invalidateChatAgent()).to.not.throw();
    });

    it('can be called multiple times without error', () => {
      invalidateChatAgent();
      invalidateChatAgent();
      invalidateChatAgent();
    });
  });

  describe('invalidateWorkspaceChatAgent()', () => {
    it('does not throw when no workspace agent is cached', () => {
      expect(() => invalidateWorkspaceChatAgent('no-such-workspace')).to.not.throw();
    });

    it('can be called multiple times without error', () => {
      invalidateWorkspaceChatAgent('ws-1');
      invalidateWorkspaceChatAgent('ws-1');
      invalidateWorkspaceChatAgent('ws-2');
    });
  });

  describe('buildWikiWriteTools()', () => {
    const expectedNames = [
      'wiki_create_page',
      'wiki_update_page',
      'wiki_add_cross_link',
      'wiki_rebaseline_source',
    ];

    it('returns the four write-capable wiki tools', () => {
      // Which wikis they may write to is resolved per call from the run's
      // thread (wiki-write-scope.ts), so there's nothing to configure here.
      const tools = buildWikiWriteTools();
      expect(tools.map((t) => t.name)).to.have.members(expectedNames);
    });

    it('builds a fresh set of tool instances on each call, not a shared singleton', () => {
      const a = buildWikiWriteTools();
      const b = buildWikiWriteTools();
      expect(a[0]).to.not.equal(b[0]);
    });
  });

  describe('buildWikiDeleteTools()', () => {
    it('provides wiki_delete_page to chat agents [unit]', () => {
      expect(buildWikiDeleteTools().map((t) => t.name)).to.deep.equal(['wiki_delete_page']);
    });

    it('keeps delete out of the write tools that task agents share [unit]', () => {
      const names = buildWikiWriteTools().map((t) => t.name);
      expect(names).to.not.include('wiki_delete_page');
    });
  });

  // Sub-agent tool set membership: previously a fixed SUB_AGENT_TOOLS array
  // in this file, now config-driven via tool-config.ts's getSubAgentToolIds()
  // — see tool-config.test.ts for coverage of its default-membership and
  // hard-exclusion behavior, and buildSubAgentAgent's own header comment in
  // chat-agent.ts for how that set is applied at build time.

  describe('estimateToolsTokens()', () => {
    it('returns 0 for an empty tool list', () => {
      expect(estimateToolsTokens([])).to.equal(0);
    });

    it('scales up with a larger description/schema payload', () => {
      const small = estimateToolsTokens([makeFakeTool('small_tool', 10)]);
      const large = estimateToolsTokens([makeFakeTool('large_tool', 500)]);
      expect(large).to.be.greaterThan(small);
    });

    it('sums per-tool estimates across multiple tools', () => {
      const one = estimateToolsTokens([makeFakeTool('t1', 100)]);
      const two = estimateToolsTokens([makeFakeTool('t1', 100), makeFakeTool('t2', 100)]);
      expect(two).to.be.greaterThan(one);
    });

    it('falls back to name+description and logs a warning when schema conversion throws', () => {
      const log = captureLogCalls('warn');
      try {
        const result = estimateToolsTokens([makePoisonTool('cursed_tool')]);
        expect(result).to.be.greaterThan(0);
        expect(log.calls).to.have.length.greaterThan(0);
        expect(log.calls[0]!.message).to.include('tool schema estimate failed');
      } finally {
        log.restore();
      }
    });
  });

  describe('createContextWindowMiddleware()', () => {
    function fakeRequest(tools: unknown[], messages: unknown[], systemMessage: unknown) {
      return {
        tools,
        messages,
        systemMessage,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any;
    }

    // Long enough that its message-only token estimate comfortably clears
    // MIN_BUDGET_FLOOR (2000), so trimming triggered by tool overhead below
    // is distinguishable from the separate floor-clamping test.
    function makeLongMessageHistory(count = 100) {
      return Array.from({ length: count }, (_, i) =>
        i % 2 === 0
          ? new HumanMessage(`question number ${i}: `.repeat(10))
          : new AIMessage(`answer number ${i}: `.repeat(10)),
      );
    }

    const systemMessage = new SystemMessage('You are a helpful assistant.');

    describe('wrapModelCall', () => {
      it('does not trim when no tools are bound and messages alone fit under maxTokens', async () => {
        const messages = makeLongMessageHistory();
        const middleware = createContextWindowMiddleware({
          enabled: true,
          maxTokens: 1_000_000,
          safetyMarginPct: 0.85,
        });

        let seenMessages: unknown[] = [];
        const handler = async (req: { messages: unknown[] }) => {
          seenMessages = req.messages;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return {} as any;
        };

        await middleware.wrapModelCall!(fakeRequest([], messages, systemMessage), handler);

        expect(seenMessages.length).to.equal(messages.length);
      });

      it('trims once tool-schema overhead is counted for the same maxTokens/messages (regression test for #127)', async () => {
        const messages = makeLongMessageHistory();
        const bigTools = Array.from({ length: 15 }, (_, i) => makeFakeTool(`tool_${i}`, 500));
        const toolsTokens = estimateToolsTokens(bigTools);

        // Ceiling sits comfortably above the tool overhead alone (so this
        // isn't the MIN_BUDGET_FLOOR case) but the remaining message budget
        // is deliberately small relative to the full 100-message history.
        const maxTokens = Math.ceil((toolsTokens + 2500) / 0.85);
        const middleware = createContextWindowMiddleware({
          enabled: true,
          maxTokens,
          safetyMarginPct: 0.85,
        });

        let seenMessages: unknown[] = [];
        const handler = async (req: { messages: unknown[] }) => {
          seenMessages = req.messages;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return {} as any;
        };

        await middleware.wrapModelCall!(fakeRequest(bigTools, messages, systemMessage), handler);

        expect(seenMessages.length).to.be.lessThan(messages.length);
        expect(seenMessages.length).to.be.greaterThan(0);
      });

      it('floors the budget at MIN_BUDGET_FLOOR and logs a warning when tool overhead alone exceeds the ceiling', async () => {
        const messages = makeLongMessageHistory();
        const bigTools = Array.from({ length: 15 }, (_, i) => makeFakeTool(`tool_${i}`, 500));
        const middleware = createContextWindowMiddleware({
          enabled: true,
          maxTokens: 100,
          safetyMarginPct: 0.85,
        });

        let seenMessages: unknown[] = [];
        const handler = async (req: { messages: unknown[] }) => {
          seenMessages = req.messages;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return {} as any;
        };

        const log = captureLogCalls('warn');
        try {
          await middleware.wrapModelCall!(fakeRequest(bigTools, messages, systemMessage), handler);

          expect(seenMessages.length).to.be.lessThan(messages.length);
          expect(log.calls).to.have.length.greaterThan(0);
          expect(log.calls[0]!.message).to.include('budget floored');
        } finally {
          log.restore();
        }
      });

      it('passes the request through unmodified when disabled', async () => {
        const messages = makeLongMessageHistory();
        const bigTools = Array.from({ length: 15 }, (_, i) => makeFakeTool(`tool_${i}`, 500));
        const middleware = createContextWindowMiddleware({
          enabled: false,
          maxTokens: 100,
          safetyMarginPct: 0.85,
        });

        let seenMessages: unknown[] = [];
        const handler = async (req: { messages: unknown[] }) => {
          seenMessages = req.messages;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return {} as any;
        };

        await middleware.wrapModelCall!(fakeRequest(bigTools, messages, systemMessage), handler);

        expect(seenMessages.length).to.equal(messages.length);
      });
    });
  });
});

describe('buildWorkspaceContextBlock()', () => {
  function makeContext(overrides: Partial<WorkspaceChatContext> = {}): WorkspaceChatContext {
    return {
      name: 'Test Workspace',
      goal: null,
      description: null,
      location: '/tmp/workspace',
      createdAt: '2026-06-15T12:00:00.000Z',
      systemPrompt: null,
      wikiDomain: null,
      latestSummary: null,
      olderSummaries: [],
      taskFiles: [],
      autoApproveShell: false,
      cachedResources: '',
      ...overrides,
    };
  }

  it('renders the workspace description when set, issue #248', () => {
    const block = buildWorkspaceContextBlock(makeContext({ description: 'A test project.' }));

    expect(block).to.include('Description: A test project.');
  });

  it('omits the description line when the workspace has none, issue #248', () => {
    const block = buildWorkspaceContextBlock(makeContext({ description: null }));

    expect(block).to.not.include('Description:');
  });

  it('renders the workspace creation time via formatRunTime, issue #248', () => {
    const block = buildWorkspaceContextBlock(
      makeContext({ createdAt: '2026-01-01T00:00:00.000Z' }),
    );

    expect(block).to.include(`Created: ${formatRunTime('2026-01-01T00:00:00.000Z', env.timezone)}`);
  });

  it('invites the model to compare dated facts against the current-time fact, issue #248', () => {
    const block = buildWorkspaceContextBlock(makeContext());

    expect(block).to.include('<ambient_context>');
  });

  it('tells the model the older-summaries manifest already answers recency questions, issue #248', () => {
    const block = buildWorkspaceContextBlock(
      makeContext({
        olderSummaries: [
          {
            path: '.hashbrown/summaries/2026-05-20T10-00-00-000Z.md',
            timestamp: '2026-05-20T10-00-00-000Z',
          },
        ],
      }),
    );

    expect(block).to.include(
      '- .hashbrown/summaries/2026-05-20T10-00-00-000Z.md (generated 2026-05-20T10-00-00-000Z)',
    );
    expect(block).to.include('already everything needed to answer');
    expect(block).to.include('already complete and exhaustive, not a truncated preview');
    expect(block).to.not.include('read via shell if needed');
  });

  it('renders a Task Files manifest with the shell_exec instruction when taskFiles is non-empty (ADR-0039)', () => {
    const block = buildWorkspaceContextBlock(
      makeContext({
        taskFiles: [{ taskId: 'task-a', goal: 'Fix the flaky test', createdAt: '20260901000000' }],
      }),
    );

    expect(block).to.include('## Task files');
    expect(block).to.include('- task-a — "Fix the flaky test" (20260901000000)');
    expect(block).to.include('use shell_exec to read');
  });

  it('omits the Task Files block entirely when taskFiles is empty', () => {
    const block = buildWorkspaceContextBlock(makeContext({ taskFiles: [] }));

    expect(block).to.not.include('## Task files');
  });

  it('renders the cachedResources block when non-empty (mcp-tool-cache design)', () => {
    const block = buildWorkspaceContextBlock(
      makeContext({
        cachedResources:
          'Resources already fetched this thread:\n- some_tool(x: 1) — fresh, at ...',
      }),
    );

    expect(block).to.include('Resources already fetched this thread');
    expect(block).to.include('some_tool(x: 1)');
  });

  it('omits the cachedResources block entirely when it is an empty string', () => {
    const block = buildWorkspaceContextBlock(makeContext({ cachedResources: '' }));

    expect(block).to.not.include('Resources already fetched this thread');
  });
});
