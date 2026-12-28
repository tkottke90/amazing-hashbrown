import { randomBytes } from 'node:crypto';
import { tool } from '@langchain/core/tools';
import type { ServerTool, ClientTool } from '@langchain/core/tools';
import type { BaseMessage } from '@langchain/core/messages';
import { toJsonSchema } from '@langchain/core/utils/json_schema';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { createAgent, createMiddleware } from 'langchain';
import { z } from 'zod';
import type { RegisteredTool } from '@tkottke90/tools-manager';
import type { SqliteDatabase } from '@tkottke90/llm-common-types/db';
import { estimateTokens as estimateTokensForText } from '@tkottke90/llm-common-types/tokens';
import { getAgentInstructions } from '../config/agent-instructions.js';
import { env, ContextWindowSchema } from '../config/env.js';
import type { RoleConfig } from '../config/env.js';
import { logger, serializeError } from '../config/logger.js';
import { createProvider } from '../services/provider-factory.js';
import { toolsManager } from '../services/tools-manager.js';
import { storeToolContent } from '../services/tool-content-store.js';
import { askUserTool } from './tools/ask-user.tool.js';
import { makeShellExecTool } from './tools/shell-exec.tool.js';
import { scheduleWakeupTool } from './tools/schedule-wakeup.tool.js';
import { cancelWakeupTool } from './tools/cancel-wakeup.tool.js';
import { uploadImageTool } from './tools/upload-image.tool.js';
import { makeWikiAddCrossLinkTool } from './tools/wiki-add-cross-link.tool.js';
import { makeWikiCreatePageTool } from './tools/wiki-create-page.tool.js';
import { wikiLintTool } from './tools/wiki-lint.tool.js';
import { wikiLocateTool } from './tools/wiki-locate.tool.js';
import { wikiOrientTool } from './tools/wiki-orient.tool.js';
import { wikiReadPageTool } from './tools/wiki-read-page.tool.js';
import { makeWikiRebaselineSourceTool } from './tools/wiki-rebaseline-source.tool.js';
import { wikiRegisterDomainTool } from './tools/wiki-register-domain.tool.js';
import { wikiSearchTool } from './tools/wiki-search.tool.js';
import { makeWikiUpdatePageTool } from './tools/wiki-update-page.tool.js';
import { makeWikiDeletePageTool } from './tools/wiki-delete-page.tool.js';
import { rlmQueryTool } from './tools/rlm-query.tool.js';
import { searchHarnessDocsTool } from './tools/search-harness-docs.tool.js';
import { makeSearchSkillsTool } from './tools/search-skills.tool.js';
import { makeUseSkillTool } from './tools/use-skill.tool.js';
import { makeSearchMcpToolsTool } from './tools/search-mcp-tools.tool.js';
import { makeUseMcpToolsTool } from './tools/use-mcp-tools.tool.js';
import { createMcpToolDiscoveryMiddleware } from './mcp-tool-discovery.middleware.js';
import { searchConversationTool } from './tools/search-conversation.tool.js';
import { searchThreadsTool } from './tools/search-threads.tool.js';
import { webFetchTool } from './tools/web-fetch.tool.js';
import { makeGetToolKeyTool } from './tools/get-tool-key.tool.js';
import { toolStub, STUB_THRESHOLD_CHARS } from './tools/tool-stub.js';
import { makeUpdateWidgetContentTool } from './tools/update-widget-content.tool.js';
import { getAfterAgentContextSchema, runAfterAgentPipeline } from './after-agent.js';
import { buildSystemPrompt } from './system-prompt.js';
import { boundaryAwareTrim } from './summary-boundary.js';
import { createHistoryCompactionMiddleware } from './history-compaction.middleware.js';
import { contentBlockSanitizerMiddleware } from './content-block-sanitizer.middleware.js';
import { createRecursionGuardMiddleware } from './recursion-guard.middleware.js';
import { createSkillExpansionMiddleware } from './skill-expansion.middleware.js';
import { attachmentAwarenessMiddleware } from './attachment-awareness.middleware.js';
import { wikiReferenceExpansionMiddleware } from './wiki-reference-expansion.middleware.js';
import { binaryContentFetchMiddleware } from './binary-content-fetch.middleware.js';
import { createSkillGatedToolsMiddleware } from './skill-gated-tools.middleware.js';
import { createSkillGatedMcpToolsMiddleware } from './skill-gated-mcp-tools.middleware.js';
import { leakedToolCallMiddleware } from './leaked-tool-call.middleware.js';
import { skillScopedToolsMiddleware } from './skill-scoped-tools.middleware.js';
import { toolErrorRecoveryMiddleware } from './tool-error-recovery.middleware.js';
import { toolSyntaxMiddleware } from './middleware/tool-syntax.middleware.js';
import { toolAccessMiddleware } from './tool-access.middleware.js';
import { ambientContextMiddleware } from './ambient-context.middleware.js';
import { wikiOrientationContextMiddleware } from './wiki-orientation-context.middleware.js';
import { modelInputSnapshotMiddleware } from './model-input-snapshot.middleware.js';
import {
  getSubAgentToolIds,
  toBoundMatchKeys,
  getExplicitlySubAgentExcludedIds,
  getCacheableToolIds,
  listResolvedToolSettings,
} from './tool-config.js';
import {
  getCacheEntry,
  isExpired,
  upsertCacheEntry,
  isMcpToolCacheEnabled,
} from '../services/mcp-tool-cache.js';
import { syncMcpToolStatus } from './mcp-tool-status.js';
import { AgentCache } from './agent-cache.js';
import { getToolSettingsStore } from '../services/tool-settings-store.js';
import { makeCreateWorkspaceTool } from './tools/create-workspace.tool.js';
import { makeCreateProjectTool } from './tools/create-project.tool.js';
import { makeCompleteTaskTool, type CompleteTaskCall } from './tools/complete-task.tool.js';
import { makeHandOffTaskTool, type HandOffTaskCall } from './tools/hand-off-task.tool.js';
import {
  makeBlockOnUserActionTool,
  type BlockOnUserActionCall,
} from './tools/block-on-user-action.tool.js';
import { makeReadTaskRunTool } from './tools/read-task-run.tool.js';
import { makeUpdatePlanTool, type UpdatePlanTaskFile } from './tools/update-plan.tool.js';
import { makeDisableRecurrenceTool } from './tools/disable-recurrence.tool.js';
import { makeWriteTaskNoteTool } from './tools/write-task-note.tool.js';
import { makeReadTaskNotesTool } from './tools/read-task-notes.tool.js';
import { createTaskFileStateMiddleware } from './task-file-state.middleware.js';
import { spawnSubAgentTool } from './tools/spawn-sub-agent.tool.js';
import { makeCreateTasksTool } from './tools/create-tasks.tool.js';
import { listTasksTool } from './tools/list-tasks.tool.js';
import { getTaskOutcomeTool } from './tools/get-task-outcome.tool.js';
import { readWorkspaceTaskRunTool } from './tools/read-workspace-task-run.tool.js';
import { proposeFileMergeTool } from './tools/propose-file-merge.tool.js';
import { makeCreateAppSkillTool } from './tools/create-app-skill.tool.js';
import { makeEditAppSkillTool } from './tools/edit-app-skill.tool.js';
import { makeCreateWorkspaceSkillTool } from './tools/create-workspace-skill.tool.js';
import { makeEditWorkspaceSkillTool } from './tools/edit-workspace-skill.tool.js';
import { makeGetSkillSourceTool } from './tools/get-skill-source.tool.js';
import { makeCreateSkillArtifactTool } from './tools/create-skill-artifact.tool.js';
import { makeUpdateSkillArtifactTool } from './tools/update-skill-artifact.tool.js';
import { makeDeleteSkillArtifactTool } from './tools/delete-skill-artifact.tool.js';
import { makeTestSkillArtifactTool } from './tools/test-skill-artifact.tool.js';
import { makeReadSkillReferenceTool } from './tools/read-skill-reference.tool.js';
import { makeRunSkillScriptTool } from './tools/run-skill-script.tool.js';
import { getWorkspaceStore, type Task } from '../services/workspace-store.js';
import { skillsManager } from '../services/skills-manager.js';
import { resolveWorkspaceSkills, type SkillReader } from '../services/workspace-skills.js';
import { buildTaskContextBlock, formatRunTime } from './task-context.js';
import { resolveRunBudget } from './run-budget.js';

// Set once at startup (see api/src/index.ts) with the same shared db
// connection every other store uses. SqliteSaver accepts the connection
// directly — no separate file, no separate connection.
let _checkpointerDb: SqliteDatabase | null = null;
let _checkpointer: SqliteSaver | null = null;

export function initChatAgent(db: SqliteDatabase): void {
  _checkpointerDb = db;
}

// Exported so the threads route/handlers can call deleteThread()/list()/put()
// directly for delete and fork support — same singleton the agent itself uses.
export function getCheckpointer(): SqliteSaver {
  if (!_checkpointer) {
    if (!_checkpointerDb) {
      throw new Error('Chat agent not initialised — call initChatAgent() first');
    }
    _checkpointer = new SqliteSaver(_checkpointerDb);
  }
  return _checkpointer;
}

// Fires once per completed turn (does not fire on a turn that pauses via
// interrupt() — only once the turn, including a resumed HITL turn, actually
// completes). The pipeline itself is fire-and-forget: this hook must not
// await it, or the framework would hold the turn's response open until the
// background wiki-write pipeline finishes.
const afterAgentMiddleware = createMiddleware({
  name: 'AfterAgentMiddleware',
  contextSchema: getAfterAgentContextSchema(),
  afterAgent: (state, runtime) => {
    const threadId = runtime.configurable?.thread_id;
    if (threadId) {
      void runAfterAgentPipeline({
        threadId,
        messages: state.messages,
        provider: runtime.context?.provider,
        model: runtime.context?.model,
        requestAfterAgentEnabled: runtime.context?.afterAgentEnabled,
        workspaceId:
          typeof runtime.configurable?.workspaceId === 'string'
            ? runtime.configurable.workspaceId
            : undefined,
      }).catch((err: unknown) => {
        logger.error('after-agent: pipeline failed to start', {
          threadId,
          err: serializeError(err),
        });
      });
    }
    return undefined;
  },
});

// Sums the shared per-text estimate (@tkottke90/llm-common-types/tokens)
// across a message list. Used by the context window middleware to avoid a
// model round-trip for counting — accurate enough for the purpose of
// keeping context below a configurable ceiling. Exported so
// history-compaction.middleware.ts's proactive threshold check measures the
// same thing ContextWindowMiddleware's reactive trim measures, rather than a
// second, driftable copy of this reducer.
export function estimateTokens(messages: BaseMessage[]): number {
  return messages.reduce((sum, m) => {
    const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
    return sum + estimateTokensForText(text);
  }, 0);
}

type ContextWindowConfig = z.infer<typeof ContextWindowSchema>;

// A misconfigured ceiling (maxTokens too low for the bound tool set) must
// never trim the message budget to zero/negative — trimMessages requires a
// positive budget to preserve startOn:'human' tool-call/tool-result pairing.
// Hitting this floor means the ceiling can't actually be honored for this
// tool set; wrapModelCall logs a warning when it does (see below).
const MIN_BUDGET_FLOOR = 2000;

// Sums each bound tool's real wire-format size: its JSON-schema form (via
// @langchain/core's toJsonSchema — the same conversion LangChain uses when
// binding tools to a provider request, so it works whether a tool's .schema
// is a Zod instance, as every tool in this app's STATIC_CHAT_TOOLS/MCP sets
// is, or already-JSON-Schema) plus its description. ServerTool entries
// (opaque provider built-ins, unused in this app today) have no .schema and
// are skipped rather than estimated. A per-tool failure (an unrepresentable
// Zod branch, e.g.) falls back to name+description only rather than
// breaking the whole estimate — this feeds a soft budget check, not
// something that should be able to take down a live chat turn.
// Exported for direct testing — same rationale as buildWikiWriteTools() below.
export function estimateToolsTokens(tools: (ServerTool | ClientTool)[]): number {
  return tools.reduce((sum, t) => {
    const name = 'name' in t && typeof t.name === 'string' ? t.name : 'unknown';
    const description =
      'description' in t && typeof t.description === 'string' ? t.description : '';

    if (!('schema' in t) || !t.schema) return sum;

    try {
      const jsonSchema = toJsonSchema(t.schema, { unrepresentable: 'any' });
      return sum + estimateTokensForText(JSON.stringify(jsonSchema) + description);
    } catch (err) {
      logger.warn('contextWindow: tool schema estimate failed, using name/description fallback', {
        tool: name,
        err: serializeError(err as Error),
      });
      return sum + estimateTokensForText(name + description);
    }
  }, 0);
}

// Two-stage trim, split by concern:
//   - beforeModel (below) is coarse and message-only — it structurally
//     cannot see the bound tool list (beforeModel's signature has no
//     `tools` field at all), so its job is bounding what gets *persisted*
//     to the SQLite checkpoint over a long thread, not the exact per-call
//     request size.
//   - wrapModelCall is the actual enforcement point: it's the only hook
//     that receives request.tools (already filtered by
//     skillGatedToolsMiddleware, which runs earlier in the middleware
//     array and therefore wraps this one from the outside), so it can
//     account for tool-schema overhead the beforeModel trim never saw.
//     This trim is call-scoped only — it does not write back to graph
//     state, unlike beforeModel's.
// See docs/superpowers/specs/2026-09-04-context-window-tool-schema-overhead-design.md.
export function createContextWindowMiddleware(cfg?: ContextWindowConfig) {
  return createMiddleware({
    name: 'ContextWindowMiddleware',
    beforeModel: async (state, runtime) => {
      // Enabled by default; only skip if explicitly set to false.
      if (cfg?.enabled === false) return undefined;

      const trimmed = await boundaryAwareTrim(
        state.messages as BaseMessage[],
        cfg?.maxTokens ?? 32000,
        estimateTokens,
        true,
        runtime?.configurable?.thread_id,
      );
      if (trimmed.length === state.messages.length) return undefined;

      logger.debug('contextWindow: trimmed message history', {
        before: state.messages.length,
        after: trimmed.length,
        maxTokens: cfg?.maxTokens ?? 32000,
      });

      return { messages: trimmed };
    },
    wrapModelCall: async (request, handler) => {
      if (cfg?.enabled === false) return handler(request);

      const toolsTokens = estimateToolsTokens(request.tools);
      const systemTokens = estimateTokens([request.systemMessage]);
      const ceiling = (cfg?.maxTokens ?? 32000) * (cfg?.safetyMarginPct ?? 0.85);
      const budget = Math.max(ceiling - toolsTokens - systemTokens, MIN_BUDGET_FLOOR);

      if (budget === MIN_BUDGET_FLOOR) {
        logger.warn('contextWindow: tool/system overhead exceeds ceiling, budget floored', {
          toolsTokens,
          systemTokens,
          ceiling,
          floor: MIN_BUDGET_FLOOR,
        });
      }

      const trimmed = await boundaryAwareTrim(
        request.messages as BaseMessage[],
        budget,
        estimateTokens,
        false, // system already counted separately above
        request.runtime?.configurable?.thread_id,
      );
      if (trimmed.length !== request.messages.length) {
        logger.debug('contextWindow: trimmed at wrapModelCall (tool-schema-aware)', {
          before: request.messages.length,
          after: trimmed.length,
          toolsTokens,
          systemTokens,
          budget,
        });
      }

      return handler({ ...request, messages: trimmed });
    },
  });
}

// Registrations are resolved live from skillsManager on every model call
// (issue #409) — no static array to pass in here, the default accessor
// already reads the real production singleton.
const skillGatedToolsMiddleware = createSkillGatedToolsMiddleware();

// RegisteredTool.parameters is typed z.ZodType, not ZodObject — most MCP
// tools' top-level schema happens to be an object schema, but nothing
// guarantees it. Checks for `.extend` at runtime (duck-typed, not
// `instanceof z.ZodObject`: @langchain/mcp-adapters produces a zod v3
// schema at runtime, structurally cast to this file's zod v4 ZodType — see
// mcp-client.ts's own comment on that cast — so an instanceof check against
// this file's v4 ZodObject class would not reliably match a v3-constructed
// instance). A tool whose schema isn't extendable this way is never
// treated as cacheable at runtime, even if cacheable: true is configured
// for it — a cache with no forceRefresh bypass lever would be strictly
// worse than today's unconditional-execute behavior, so this logs and
// declines rather than caching it unsafely.
function extendWithForceRefresh(parameters: z.ZodType): { schema: z.ZodType; ok: boolean } {
  const maybeObject = parameters as unknown as {
    extend?: (shape: Record<string, z.ZodType>) => z.ZodType;
  };
  if (typeof maybeObject.extend !== 'function') {
    return { schema: parameters, ok: false };
  }
  const schema = maybeObject.extend({
    forceRefresh: z
      .boolean()
      .optional()
      .describe(
        'Bypass the cached result for this exact call and fetch fresh. Without this set to ' +
          'true, calling this tool again with the same arguments is served from cache, not ' +
          'actually re-run — deciding to "check again" and then repeating the call with this ' +
          'omitted accomplishes nothing. Use it only when you have concrete reason to believe ' +
          'the underlying data changed since the last fetch — you or the user just wrote to it ' +
          '— not as a default. A resource already listed in your workspace context as fresh ' +
          'does not need this; one marked stale there is still worth reusing unless this call ' +
          'specifically needs current data.',
      ),
  });
  return { schema, ok: true };
}

function renderCacheHitMessage(hit: { diskPath: string | null; kvKey: string }): string {
  const where = hit.diskPath ?? `get_tool_key with this threadId and toolKey "${hit.kvKey}"`;
  return (
    `Already have this result (not past its cache window) — see ${where} instead of ` +
    `re-fetching. Pass forceRefresh: true if you specifically need a fresh copy.`
  );
}

// Binds by boundName, not name — name is bare and not guaranteed unique
// across MCP servers (two servers can expose an identically-named tool);
// boundName is the server-qualified form (see @tkottke90/tools-manager's
// RegisteredTool) that's actually safe to give the model as a tool name.
//
// cacheTtlByBoundName (boundName -> resolved ttlMs) is this tool's sole
// cacheable gate: presence means tool-config.ts's getCacheableToolIds()
// marked this tool cacheable and resolved its TTL (per-tool override or
// the env.chat.mcpToolCache.ttlMs default); absence means "not cacheable" —
// see loadMcpTools()'s buildMcpCacheTtlMap(), which builds this map once
// per agent build rather than resolving tool settings on every call.
export function mcpToolToLangChain(
  t: RegisteredTool,
  cacheTtlByBoundName: Map<string, number>,
  workspaceLocation?: string,
) {
  const configuredTtlMs = cacheTtlByBoundName.get(t.boundName);
  let cacheable = false;
  let schema: z.ZodType = t.parameters;

  if (configuredTtlMs !== undefined) {
    const extended = extendWithForceRefresh(t.parameters);
    if (extended.ok) {
      schema = extended.schema;
      cacheable = true;
    } else {
      logger.warn(
        'mcpToolToLangChain: tool is configured cacheable but its parameter schema cannot be ' +
          'extended with forceRefresh — caching skipped for this tool',
        { boundName: t.boundName },
      );
    }
  }

  return tool(
    async (args: Record<string, unknown>, config) => {
      const threadId = config?.configurable?.thread_id as string | undefined;
      const { forceRefresh, ...realArgs } = args as { forceRefresh?: boolean } & Record<
        string,
        unknown
      >;

      if (cacheable && threadId && !forceRefresh && isMcpToolCacheEnabled()) {
        const hit = getCacheEntry(threadId, t.boundName, realArgs);
        if (hit && !isExpired(hit)) {
          return renderCacheHitMessage(hit);
        }
      }

      const result = await t.execute(realArgs);
      const text = typeof result === 'string' ? result : JSON.stringify(result);

      if (cacheable && threadId && isMcpToolCacheEnabled()) {
        const entry = await upsertCacheEntry(
          threadId,
          t.boundName,
          realArgs,
          text,
          configuredTtlMs!,
          workspaceLocation,
        );
        if (text.length > STUB_THRESHOLD_CHARS) {
          return toolStub(text, { tool: t.boundName, key: entry.kvKey, threadId }, [
            { name: 'preview', content: text.slice(0, 1000) },
          ]);
        }
        return text;
      }

      // Same offload treatment web_fetch.tool.ts already gives its own
      // oversized results — large MCP tool output (a full page fetch, a
      // JSON dump) shouldn't sit in message history uncapped. See #354.
      // Untouched for non-cacheable tools; a cacheable tool's offload is
      // handled above via the cache's own stable kvKey instead of minting
      // a fresh one here.
      if (
        env.chat?.mcpToolStub?.enabled !== false &&
        text.length > STUB_THRESHOLD_CHARS &&
        threadId
      ) {
        const toolKey = `kv_${randomBytes(4).toString('hex')}`;
        storeToolContent(threadId, toolKey, text);
        return toolStub(text, { tool: t.boundName, key: toolKey, threadId }, [
          { name: 'preview', content: text.slice(0, 1000) },
        ]);
      }

      return text;
    },
    {
      name: t.boundName,
      description: t.description,
      schema,
    },
  );
}

// Built-ins use their original LangChain tool objects to preserve interrupt()
// semantics. Shared by buildChatAgent and buildWorkspaceChatAgent so both
// agent flavors see the exact same tool set — MCP tools are appended
// separately by loadMcpTools() since they're fetched, not static.
// shell_exec is NOT here — it's built per-agent via makeShellExecTool() below
// so workspace/task agents can bind it to that workspace's own directory.
// spawn_sub_agent is included here too — every flavor built from this array
// (interactive chat, workspace chat, and buildTaskAgent below) may delegate
// to a sub-agent. buildSubAgentAgent() spreads this array too now (its tool
// set is config-driven, per getSubAgentToolIds() — see its own comment), but
// spawn_sub_agent and ask_user are hard-excluded there regardless of config,
// which is what structurally blocks a sub-agent from nesting another
// spawn_sub_agent call.
// Exported for direct testing (chat-agent.test.ts) — lets a test assert
// 'create_tasks' is structurally absent from the plain-chat tool list
// without having to construct a full agent (which needs a real provider).
export const STATIC_CHAT_TOOLS = [
  askUserTool,
  uploadImageTool,
  wikiSearchTool,
  wikiReadPageTool,
  wikiLocateTool,
  wikiOrientTool,
  wikiLintTool,
  wikiRegisterDomainTool,
  webFetchTool,
  rlmQueryTool,
  searchHarnessDocsTool,
  searchConversationTool,
  searchThreadsTool,
  spawnSubAgentTool,
  makeUpdateWidgetContentTool(),
];

// Timed wake-ups (issue #191) — interactive chat and workspace chat only.
// Deliberately not in STATIC_CHAT_TOOLS, which task and sub-agent builders
// spread: a task run settles when its turn ends, so there is nothing for a
// wake-up to resume (docs/superpowers/specs/2026-09-27-agent-wait-design.md
// D3). Exported for chat-agent.test.ts.
export const WAKEUP_TOOLS = [scheduleWakeupTool, cancelWakeupTool];

// Skill sources. search_skills and slash-command expansion are built per
// agent (not shared singletons) because what they read depends on the
// agent's scope: plain chat sees the global skills; anything scoped to a
// workspace also sees that workspace's .agents/skills (resolved fresh on each
// call — see services/workspace-skills.ts). An unknown or missing workspace
// falls back to the global skills rather than failing the turn.
type SkillSource = () => Promise<SkillReader>;

const globalSkills: SkillSource = async () => skillsManager;

function workspaceSkills(workspaceId: string | null | undefined): SkillSource {
  if (!workspaceId) return globalSkills;
  return async () => (await resolveWorkspaceSkills(workspaceId)) ?? skillsManager;
}

function buildSkillTools(skills: SkillSource) {
  // use_skill rides with search_skills: it takes the same per-agent source,
  // so a self-invoked skill resolves exactly as /name would for that agent.
  return [makeSearchSkillsTool(skills), makeUseSkillTool(skills)];
}

// Skill-gated tools — which skill(s) unlock them is declared on each
// skill's own SKILL.md frontmatter `tools` field (issue #409), not here.
// Graph-registered like STATIC_CHAT_TOOLS (so ToolNode can execute them),
// but hidden from the model until their matching skill is invoked; gating
// only affects what skillGatedToolsMiddleware exposes to the model
// per-call. Built fresh per
// agent construction (not a module-scope constant) — same reason as
// buildWikiWriteTools() below: create-workspace.tool.ts's own import chain
// leads back to this file (via workspaces.handlers.ts), so calling the
// factories at module load time would hit a circular-import TDZ error.
function buildGatedTools() {
  return [makeCreateWorkspaceTool(), makeCreateProjectTool()];
}

// create-skill's own gated tools (its frontmatter `tools` field, issue
// #409) — a deliberate asymmetry from buildGatedTools() above: spread into
// buildChatAgent and buildWorkspaceChatAgent only, NOT buildTaskAgent. This
// is an interactive, ask_user-driven guided interview, which doesn't fit an
// automated/background task run the way a one-shot create_workspace/
// create_project call does — don't "fix" this by adding it to
// buildTaskAgent to match buildGatedTools()'s spread there. Also never
// added to buildSubAgentAgent's candidatePool, same as buildGatedTools()
// itself — that pool never spreads either array in today, so both are
// excluded by omission. Built fresh per agent construction, same
// TDZ/circular-import reasoning as buildGatedTools().
function buildCreateSkillTools() {
  return [
    makeCreateAppSkillTool(),
    makeEditAppSkillTool(),
    makeCreateWorkspaceSkillTool(),
    makeEditWorkspaceSkillTool(),
    makeGetSkillSourceTool(),
    makeCreateSkillArtifactTool(),
    makeUpdateSkillArtifactTool(),
    makeDeleteSkillArtifactTool(),
    makeTestSkillArtifactTool(),
  ];
}

// Skill-Scoped Tools (read_skill_reference, run_skill_script) — visible
// whenever ANY skill is Active (skillScopedToolsMiddleware), not gated to
// one specific skill the way buildCreateSkillTools() above is. Spread into
// every builder that also binds use_skill (chat, workspace chat, task, and
// the sub-agent candidate pool): a task or sub-agent run has no slash
// command, but use_skill sets activeSkill from a tool call, so a loaded
// skill must be able to read its own references and run its scripts there
// too. Built fresh per agent construction, same TDZ/circular-import
// reasoning as buildGatedTools().
function buildSkillScopedTools() {
  return [makeReadSkillReferenceTool(), makeRunSkillScriptTool()];
}

// Workspace/task-scoped-only tools — bound wherever workspace or task
// context exists (buildWorkspaceChatAgent, buildTaskAgent) but never in
// buildChatAgent (plain chat has no workspaceId to create tasks against)
// and never in buildSubAgentAgent's candidatePool (a bounded, read-only
// delegation unit has no business queuing further autonomous work — same
// reasoning as ask_user/spawn_sub_agent's hard exclusion there, enforced
// here by omission rather than an explicit denylist, since this pool never
// includes it as a candidate in the first place). Built fresh per agent
// construction, not a module-scope constant, for the same reason
// buildGatedTools() is.
// callingTaskId, when set, is the id of the task whose own run is building
// this tool set — passed straight through to create_tasks so its
// asCohort validation knows which task is calling (see
// create-tasks.tool.ts). Omitted for plain workspace chat, which has no
// task in scope and can never be a cohort holder.
export function buildWorkspaceScopedTools(callingTaskId?: string) {
  return [makeCreateTasksTool(undefined, undefined, undefined, callingTaskId)];
}

// disable_recurrence is bound only for a cron_repeat task — pulled out as
// its own pure helper (same reasoning as buildTaskVisibilityTools below)
// so the triggerType gate is directly unit-testable without buildTaskAgent's
// createProvider() call. See
// docs/superpowers/specs/2026-10-28-disable-recurrence-design.md.
export function buildTaskRecurrenceTools(task: Task) {
  return task.triggerType === 'cron_repeat' ? [makeDisableRecurrenceTool(task.id)] : [];
}

// Lets workspace chat answer "why did task X fail" and similar — list_tasks
// is the locate step (returns however many tasks match a plain filter, the
// same role wiki_locate plays for the wiki write tools), get_task_outcome
// and read_workspace_task_run then take only an exact taskId already seen
// there. Bound only in buildWorkspaceChatAgent, never in buildTaskAgent (an
// automated run already has its own narrowly-scoped read_task_run) or
// buildSubAgentAgent's candidate pool (a bounded delegation unit has no
// business browsing the task board — same reasoning buildWorkspaceScopedTools
// above already documents for create_tasks). See
// docs/superpowers/specs/2026-10-13-workspace-task-visibility-design.md.
export function buildTaskVisibilityTools() {
  return [listTasksTool, getTaskOutcomeTool, readWorkspaceTaskRunTool];
}

// propose_file_merge is bound only here, not in buildGatedTools() (shared by
// buildChatAgent/buildTaskAgent) — file tabs are a workspace-chat-only UI
// concept, so scoping the binding itself (not just the skill gate) is what
// keeps this tool genuinely unreachable outside workspace chat, rather than
// merely hidden-but-present. See docs/superpowers/specs/2026-10-12-
// workspace-file-explorer-sync-and-delete-design.md §2.
export function buildFileConflictTools() {
  return [proposeFileMergeTool];
}

// The four write-capable wiki tools. Each resolves which wikis it may write
// to on every call, from the run's thread/workspace — never captured here,
// since agents are cached per workspace while the scope can change under
// them. See services/wiki-write-scope.ts and issue #202.
export function buildWikiWriteTools() {
  return [
    makeWikiCreatePageTool(),
    makeWikiUpdatePageTool(),
    makeWikiAddCrossLinkTool(),
    makeWikiRebaselineSourceTool(),
  ];
}

// Deliberately not part of buildWikiWriteTools(), which tasks and sub-agents
// also bind: a delete needs a user's approval, so only chat agents get it.
export function buildWikiDeleteTools() {
  return [makeWikiDeletePageTool()];
}

// boundName -> resolved ttlMs for every tool-settings-marked-cacheable MCP
// tool (category: 'mcp' && cacheable: true — see tool-config.ts's
// getCacheableToolIds()). Built once per loadMcpTools() call rather than
// resolved per tool-call, since tool settings don't change mid-build.
// Absence from the returned map is mcpToolToLangChain's sole "not
// cacheable" signal.
function buildMcpCacheTtlMap(): Map<string, number> {
  const cacheableIds = getCacheableToolIds();
  const map = new Map<string, number>();
  if (cacheableIds.size === 0) return map;

  const defaultTtlMs = env.chat?.mcpToolCache?.ttlMs ?? 5 * 60 * 1000;
  for (const item of listResolvedToolSettings()) {
    if (!cacheableIds.has(item.toolId)) continue;
    const [boundName] = toBoundMatchKeys(new Set([item.toolId]));
    if (boundName) map.set(boundName, item.cacheTtlMs ?? defaultTtlMs);
  }
  return map;
}

// workspaceLocation is undefined for plain chat (buildChatAgent, which has
// no workspace) and set for every workspace-bearing builder
// (buildWorkspaceChatAgent, buildTaskAgent/buildSubAgentAgent when a
// workspaceScope is present) — threaded through to mcpToolToLangChain so a
// cacheable tool's oversized result can be written to
// .hashbrown/tool-key/ the same way get_tool_key already does, instead of
// staying KV-only.
async function loadMcpTools(workspaceLocation?: string) {
  // Trigger MCP initialization so mcpTools are populated
  await toolsManager.getTools().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn('MCP initialization failed — MCP tools will be unavailable', { err: message });
  });

  // Write-through into tool_settings BEFORE this function returns, so any
  // MCP tool bound below already has a row by the time toolAccessMiddleware
  // runs on this same agent's first turn — otherwise a freshly-discovered
  // tool with no row yet would look "not effective" and get filtered out
  // entirely until an unrelated refresh happened to run first.
  syncMcpToolStatus(toolsManager, getToolSettingsStore());

  const cacheTtlByBoundName = buildMcpCacheTtlMap();

  const mcpTools = toolsManager
    .list()
    .filter((t) => t.source === 'mcp')
    .map((t) => mcpToolToLangChain(t, cacheTtlByBoundName, workspaceLocation));

  if (mcpTools.length > 0) {
    logger.info(`Loaded ${mcpTools.length} MCP tool(s)`, {
      tools: mcpTools.map((t) => t.name),
    });
  }

  return mcpTools;
}

async function buildChatAgent(provider?: string, model?: string) {
  const llm = createProvider(provider, model);
  const mcpTools = await loadMcpTools();

  const systemPrompt = buildSystemPrompt(getAgentInstructions());
  const agent = createAgent({
    model: llm,
    tools: [
      makeShellExecTool(undefined, { wakeupAvailable: true }),
      makeGetToolKeyTool(),
      makeSearchMcpToolsTool(),
      makeUseMcpToolsTool(),
      ...STATIC_CHAT_TOOLS,
      ...WAKEUP_TOOLS,
      ...buildSkillTools(globalSkills),
      ...buildGatedTools(),
      ...buildCreateSkillTools(),
      ...buildSkillScopedTools(),
      ...buildWikiWriteTools(),
      ...buildWikiDeleteTools(),
      ...mcpTools,
    ],
    systemPrompt,
    checkpointer: getCheckpointer(),
    middleware: [
      contentBlockSanitizerMiddleware,
      createRecursionGuardMiddleware({
        recursionLimit: resolveRunBudget().llmCalls,
        warnThreshold: env.agent?.recursionWarnThreshold ?? 0.75,
        loopGuard: env.agent?.loopGuard,
        escalationMode: 'interrupt',
      }),
      createSkillExpansionMiddleware(globalSkills),
      // No-op here and in buildWorkspaceChatAgent (see its own header
      // comment) — called with no taskId/taskFile, since neither builder
      // binds write_task_note/read_task_notes/a taskFile-aware update_plan.
      // Rides along purely so ChatAgent's tuple type stays in lockstep
      // across buildChatAgent/buildWorkspaceChatAgent/buildTaskAgent, the
      // same reason attachmentAwarenessMiddleware/binaryContentFetchMiddleware
      // ride along in buildTaskAgent despite being a no-op there.
      createTaskFileStateMiddleware(),
      attachmentAwarenessMiddleware,
      wikiReferenceExpansionMiddleware,
      binaryContentFetchMiddleware,
      toolSyntaxMiddleware,
      skillGatedToolsMiddleware,
      skillScopedToolsMiddleware,
      // Last wrapToolCall entry — the final safety net before a tool's own
      // error ever reaches ToolNode. Position doesn't affect correctness
      // (any wrapToolCall that itself catches would intercept regardless),
      // but this keeps "catches everything else missed" legible.
      toolErrorRecoveryMiddleware,
      toolAccessMiddleware,
      createMcpToolDiscoveryMiddleware(mcpTools),
      createSkillGatedMcpToolsMiddleware(mcpTools),
      // Must stay after every middleware that filters request.tools: it checks a
      // leaked call against the final bound set. See leaked-tool-call.middleware.ts.
      leakedToolCallMiddleware,
      ambientContextMiddleware,
      wikiOrientationContextMiddleware,
      createHistoryCompactionMiddleware(env.chat?.contextWindow, env.chat?.historyCompaction),
      createContextWindowMiddleware(env.chat?.contextWindow),
      afterAgentMiddleware,
      // Innermost wrapModelCall — must stay last (see its header comment).
      modelInputSnapshotMiddleware,
    ],
  });

  return { agent, systemPrompt };
}

export type ChatAgent = Awaited<ReturnType<typeof buildChatAgent>>['agent'];

// ---------------------------------------------------------------------------
// Workspace chat agent — same tool set and middleware as buildChatAgent, but
// with a per-workspace system prompt (name/goal/location/wiki orientation).
// ---------------------------------------------------------------------------

export interface WorkspaceChatContext {
  name: string;
  goal: string | null;
  description: string | null;
  location: string;
  // ISO timestamp — the workspace's creation time, immutable thereafter.
  // Rendered alongside an instruction inviting the model to compare it (and
  // the olderSummaries timestamps below) against the ambient current-time
  // fact, rather than precomputing "N days ago" here: this block is cached
  // at agent-build time and reused across many turns (see
  // invalidateWorkspaceChatAgent), so a harness-baked relative phrase would
  // go stale the same way a bare Date.now() did before #244.
  createdAt: string;
  systemPrompt: string | null;
  // Resolved wiki domain name (not the raw id) for the workspace's bound
  // wiki, or null when the workspace has none configured.
  wikiDomain: string | null;
  // Full content of the most recent .hashbrown/summaries/*.md file, or null
  // if the workspace has never been summarized. See workspace-summarizer.ts.
  latestSummary: string | null;
  // Older summary files, oldest first — surfaced as a manifest rather than
  // inlined in full so steady-state system-prompt cost stays flat regardless
  // of how many summaries a long-running workspace accumulates. The agent
  // can read any of these via its bound shell-exec tool if it decides the
  // older context is relevant.
  olderSummaries: { path: string; timestamp: string }[];
  // Every Task File in the workspace (`.hashbrown/tasks/*.md`) — rendered
  // as a manifest only (ADR-0039), never full content, since unlike
  // latestSummary there's no single most-relevant one to always spend
  // context on. createdAt is the file's own 14-digit timestamp prefix, not
  // reformatted — comparable against <ambient_context> the same way the
  // summaries' timestamps already are.
  taskFiles: { taskId: string; goal: string; createdAt: string }[];
  // Skips interactive shell_exec approval for this workspace (denylist still
  // applies). Flows into tool construction only — never rendered into the
  // system prompt text below.
  autoApproveShell: boolean;
  // Pre-rendered by mcp-tool-cache.ts's renderCacheLedger(threadId) at each
  // call site below — '' when there's nothing cached yet. Deliberately a
  // plain string computed by the caller, not something this function
  // resolves itself: buildWorkspaceContextBlock stays a pure formatter, and
  // the cache lookup needs this specific call's own threadId, which only
  // the caller (already minting/holding it for the checkpointer) has.
  cachedResources: string;
}

export function buildWorkspaceContextBlock(ctx: WorkspaceChatContext): string {
  const lines = [
    `You are working within the workspace "${ctx.name}".`,
    `Location on disk: ${ctx.location}`,
    `Created: ${formatRunTime(ctx.createdAt, env.timezone)}`,
    '(Dates above and in the summaries list below are absolute — compare them against the ' +
      'current date/time in <ambient_context> to judge how recent or old something is.)',
  ];
  if (ctx.description) lines.push(`Description: ${ctx.description}`);
  if (ctx.goal) lines.push(`Goal: ${ctx.goal}`);
  if (ctx.wikiDomain) {
    lines.push(
      `Bound wiki domain: "${ctx.wikiDomain}" — this workspace's memory lives here. Wiki writes from this workspace can only go to this domain; you can still read and search other domains.`,
    );
  }
  if (ctx.systemPrompt?.trim()) {
    lines.push('', ctx.systemPrompt.trim());
  }
  if (ctx.latestSummary?.trim()) {
    lines.push('', '## Prior work summary', ctx.latestSummary.trim());
  }
  if (ctx.olderSummaries.length > 0) {
    lines.push(
      '',
      '## Earlier summaries',
      ...ctx.olderSummaries.map((s) => `- ${s.path} (generated ${s.timestamp})`),
      '',
      'This list is already complete and exhaustive, not a truncated preview — there is ' +
        'nothing to double-check by listing the directory, even if a question about ' +
        '"earlier" or "non-latest" summaries sounds like it implies more than what\'s shown ' +
        'here. ("Non-latest" distinguishes this list from the separate "Prior work summary" ' +
        'above, the one that is the latest — it is not a hint that this list is partial.) ' +
        'The path and generation timestamp above are already everything needed to answer ' +
        'which summaries exist or how long ago one was generated — compare the timestamp ' +
        'against <ambient_context> directly rather than running a shell command to check. ' +
        "Reach for shell_exec only when the user asks what a summary's content actually says.",
    );
  }
  if (ctx.taskFiles.length > 0) {
    lines.push(
      '',
      '## Task files',
      ...ctx.taskFiles.map((f) => `- ${f.taskId} — "${f.goal}" (${f.createdAt})`),
      '',
      'Full detail for any of these lives in its own file — use shell_exec to read ' +
        '.hashbrown/tasks/<file> only when the user asks about that specific task.',
    );
  }
  if (ctx.cachedResources) {
    lines.push('', ctx.cachedResources);
  }
  return lines.join('\n');
}

async function buildWorkspaceChatAgent(
  workspaceId: string,
  workspaceContext: WorkspaceChatContext,
  provider?: string,
  model?: string,
) {
  const llm = createProvider(provider, model);
  const mcpTools = await loadMcpTools(workspaceContext.location);
  const skills = workspaceSkills(workspaceId);

  const systemPrompt = buildSystemPrompt(
    getAgentInstructions(),
    buildWorkspaceContextBlock(workspaceContext),
  );
  const agent = createAgent({
    model: llm,
    tools: [
      makeShellExecTool(workspaceContext.location, {
        wakeupAvailable: true,
        autoApprove: workspaceContext.autoApproveShell,
      }),
      makeGetToolKeyTool(workspaceContext.location),
      makeSearchMcpToolsTool(),
      makeUseMcpToolsTool(),
      ...STATIC_CHAT_TOOLS,
      ...WAKEUP_TOOLS,
      ...buildSkillTools(skills),
      ...buildWorkspaceScopedTools(),
      ...buildTaskVisibilityTools(),
      ...buildGatedTools(),
      ...buildCreateSkillTools(),
      ...buildSkillScopedTools(),
      ...buildFileConflictTools(),
      ...buildWikiWriteTools(),
      ...buildWikiDeleteTools(),
      ...mcpTools,
    ],
    systemPrompt,
    checkpointer: getCheckpointer(),
    middleware: [
      contentBlockSanitizerMiddleware,
      createRecursionGuardMiddleware({
        recursionLimit: resolveRunBudget().llmCalls,
        warnThreshold: env.agent?.recursionWarnThreshold ?? 0.75,
        loopGuard: env.agent?.loopGuard,
        escalationMode: 'interrupt',
      }),
      createSkillExpansionMiddleware(skills),
      // Schema-only no-op here — see buildChatAgent's identical entry's
      // header comment for why it rides along regardless.
      createTaskFileStateMiddleware(),
      attachmentAwarenessMiddleware,
      wikiReferenceExpansionMiddleware,
      binaryContentFetchMiddleware,
      toolSyntaxMiddleware,
      skillGatedToolsMiddleware,
      skillScopedToolsMiddleware,
      // Last wrapToolCall entry — the final safety net before a tool's own
      // error ever reaches ToolNode. Position doesn't affect correctness
      // (any wrapToolCall that itself catches would intercept regardless),
      // but this keeps "catches everything else missed" legible.
      toolErrorRecoveryMiddleware,
      toolAccessMiddleware,
      createMcpToolDiscoveryMiddleware(mcpTools),
      createSkillGatedMcpToolsMiddleware(mcpTools),
      // Must stay after every middleware that filters request.tools: it checks a
      // leaked call against the final bound set. See leaked-tool-call.middleware.ts.
      leakedToolCallMiddleware,
      ambientContextMiddleware,
      wikiOrientationContextMiddleware,
      createHistoryCompactionMiddleware(env.chat?.contextWindow, env.chat?.historyCompaction),
      createContextWindowMiddleware(env.chat?.contextWindow),
      afterAgentMiddleware,
      // Innermost wrapModelCall — must stay last (see its header comment).
      modelInputSnapshotMiddleware,
    ],
  });

  return { agent, systemPrompt };
}

// Keyed by workspaceId (not just provider:model, unlike _agents below) —
// each workspace's system prompt differs (name/goal/wiki), so the cache key
// must include it or one workspace's prompt would silently leak onto
// another's session whenever they share a provider/model pair.
const _workspaceAgents = new AgentCache<{ agent: ChatAgent; systemPrompt: string }>();

export async function getWorkspaceChatAgent(
  workspaceId: string,
  workspaceContext: WorkspaceChatContext,
  provider?: string,
  model?: string,
): Promise<{ agent: ChatAgent; systemPrompt: string }> {
  const key = `${workspaceId}:${provider ?? ''}:${model ?? ''}`;
  return _workspaceAgents.getOrBuild(key, () =>
    buildWorkspaceChatAgent(workspaceId, workspaceContext, provider, model),
  );
}

// Call whenever a workspace's goal/systemPrompt/wikiId changes, or a new
// summary is generated — anything that changes what belongs in its system
// prompt. Clears only this workspace's cached agents, not every workspace's.
export function invalidateWorkspaceChatAgent(workspaceId: string): void {
  _workspaceAgents.deleteWhere((key) => key.startsWith(`${workspaceId}:`));
}

// Caches both the agent and the exact system prompt string it was built
// with, so a caller reading systemPrompt always matches the cached agent
// instance — a getter that recomputed buildSystemPrompt() independently
// could drift from it if config/AGENT.md changes between cache builds.
const _agents = new AgentCache<{ agent: ChatAgent; systemPrompt: string }>();

export async function getChatAgent(
  provider?: string,
  model?: string,
): Promise<{ agent: ChatAgent; systemPrompt: string }> {
  const key = `${provider ?? ''}:${model ?? ''}`;
  return _agents.getOrBuild(key, () => buildChatAgent(provider, model));
}

export function invalidateChatAgent(): void {
  _agents.clear();
}

// Every cached agent, for changes that alter the tool set itself (MCP config).
export function invalidateAllAgents(): void {
  _agents.clear();
  _workspaceAgents.clear();
}

// ---------------------------------------------------------------------------
// Task agent — an automated task run's agent. Not cached like the two above:
// each run's system prompt and tool set are specific to one task (its own
// goal, its own complete_task tool closed over that task's id), so rebuilding
// fresh per run is correct, not wasteful. See task-execution.ts.
// ---------------------------------------------------------------------------

// TaskContext / buildTaskContextBlock() / formatPlanChecklist() live in
// task-context.ts (side-effect-free, so bin/eval.ts can import them without
// this module's import-time setup) — re-exported here for existing importers.
export { buildTaskContextBlock, formatPlanChecklist, type TaskContext } from './task-context.js';

export interface TaskWorkspaceScope {
  workspaceContext: WorkspaceChatContext;
}

export interface TaskAgentHooks {
  // Fired by complete_task only for an accepted call (see
  // complete-task.tool.ts's nudge-once rule) — task-execution.ts's single
  // source of truth for "this run completed". Callers that don't track
  // completion (sub-agent-notification.ts) simply omit it.
  onTaskComplete?: (call: CompleteTaskCall) => void;
  // Fired by hand_off_task only for an accepted call (see
  // hand-off-task.tool.ts's nudge-once rule) — task-execution.ts's single
  // source of truth for "this run handed off".
  onHandOff?: (call: HandOffTaskCall) => void;
  // Fired by block_on_user_action for an accepted call (no nudge-once gate
  // — see block-on-user-action.tool.ts) — task-execution.ts's single source
  // of truth for "this run is externally blocked". See ADR-0059.
  onBlockOnUserAction?: (call: BlockOnUserActionCall) => void;
}

// The queue entry (run) this agent is being built for. read_task_run is
// bound only when hasPreviousRun is true — a first run has nothing to read,
// and the kickoff message is what tells the agent the tool exists. Omitted
// by callers that aren't a task run (sub-agent-notification.ts).
export interface TaskRunBinding {
  runId: string;
  hasPreviousRun: boolean;
  // entry.pauseReason === 'chat' — whether an ask_user interrupt has
  // already occurred earlier in this run, read once at build time since a
  // HITL resume rebuilds the agent (see hand-off-task.tool.ts).
  hadHitlInterrupt: boolean;
}

export async function buildTaskAgent(
  task: Task,
  provider?: string,
  model?: string,
  workspaceScope?: TaskWorkspaceScope,
  hooks?: TaskAgentHooks,
  run?: TaskRunBinding,
  taskFile?: UpdatePlanTaskFile,
): Promise<{ agent: ChatAgent; systemPrompt: string }> {
  const llm = createProvider(provider, model);
  const mcpTools = await loadMcpTools(workspaceScope?.workspaceContext.location);

  const taskBlock = buildTaskContextBlock({
    title: task.title,
    description: task.description,
    outcome: task.outcome,
    plan: task.plan,
  });
  const contextBlock = workspaceScope
    ? `${buildWorkspaceContextBlock(workspaceScope.workspaceContext)}\n\n${taskBlock}`
    : taskBlock;
  const systemPrompt = buildSystemPrompt(getAgentInstructions(), contextBlock);
  const skills = workspaceSkills(task.workspaceId);

  const agent = createAgent({
    model: llm,
    tools: [
      makeShellExecTool(workspaceScope?.workspaceContext.location, {
        autoApprove: workspaceScope?.workspaceContext.autoApproveShell,
      }),
      makeGetToolKeyTool(workspaceScope?.workspaceContext.location),
      makeSearchMcpToolsTool(),
      makeUseMcpToolsTool(),
      ...STATIC_CHAT_TOOLS,
      ...buildSkillTools(skills),
      ...buildWorkspaceScopedTools(task.id),
      ...buildTaskRecurrenceTools(task),
      ...buildGatedTools(),
      ...buildSkillScopedTools(),
      ...buildWikiWriteTools(),
      makeCompleteTaskTool(task.id, {
        // Read at call time so steps update_plan checked earlier in this
        // same run count toward complete_task's unchecked-steps nudge.
        getPlan: () => getWorkspaceStore().getTask(task.id)?.plan ?? null,
        onAccepted: hooks?.onTaskComplete,
      }),
      makeHandOffTaskTool(task.id, {
        hadHitlInterrupt: run?.hadHitlInterrupt,
        onAccepted: hooks?.onHandOff,
      }),
      makeBlockOnUserActionTool(task.id, {
        onAccepted: hooks?.onBlockOnUserAction,
      }),
      makeUpdatePlanTool(task.id, undefined, taskFile),
      ...(run?.hasPreviousRun ? [makeReadTaskRunTool(task.id, run.runId)] : []),
      ...(taskFile ? [makeWriteTaskNoteTool(), makeReadTaskNotesTool(task.id)] : []),
      ...mcpTools,
    ],
    systemPrompt,
    checkpointer: getCheckpointer(),
    middleware: [
      contentBlockSanitizerMiddleware,
      createRecursionGuardMiddleware({
        recursionLimit: resolveRunBudget().llmCalls,
        warnThreshold: env.agent?.recursionWarnThreshold ?? 0.75,
        loopGuard: env.agent?.loopGuard,
        escalationMode: 'interrupt',
        taskId: task.id,
        autoContinue: true,
      }),
      createSkillExpansionMiddleware(skills),
      // Owns the taskState graph channel's reducer and (per ADR-0047) the
      // Task File's disk persistence. Bound unconditionally (not just when
      // taskFile is set) so buildTaskAgent's middleware tuple shape never
      // depends on a runtime branch; passing taskFile through lets its
      // hooks persist, and it's a harmless no-op when there's no Task File
      // for this run.
      createTaskFileStateMiddleware(task.id, taskFile),
      // Harmless no-op here (an automated task run never carries a chat
      // attachmentId, so pendingImageFetch never gets set either), but
      // buildTaskAgent's declared return type pins `agent` to the exact
      // ChatAgent structural type derived from buildChatAgent's middleware
      // tuple — this keeps that tuple shape matching rather than loosening
      // the type. Both attachment middlewares ride along for this reason.
      // skillScopedToolsMiddleware hides its two tools until a skill is
      // Active — which a task run now reaches via use_skill (see
      // buildSkillScopedTools()'s own comment).
      attachmentAwarenessMiddleware,
      wikiReferenceExpansionMiddleware,
      binaryContentFetchMiddleware,
      toolSyntaxMiddleware,
      skillGatedToolsMiddleware,
      skillScopedToolsMiddleware,
      // Last wrapToolCall entry — the final safety net before a tool's own
      // error ever reaches ToolNode. Position doesn't affect correctness
      // (any wrapToolCall that itself catches would intercept regardless),
      // but this keeps "catches everything else missed" legible.
      toolErrorRecoveryMiddleware,
      toolAccessMiddleware,
      createMcpToolDiscoveryMiddleware(mcpTools),
      createSkillGatedMcpToolsMiddleware(mcpTools),
      // Must stay after every middleware that filters request.tools: it checks a
      // leaked call against the final bound set. See leaked-tool-call.middleware.ts.
      leakedToolCallMiddleware,
      ambientContextMiddleware,
      wikiOrientationContextMiddleware,
      createHistoryCompactionMiddleware(env.chat?.contextWindow, env.chat?.historyCompaction),
      createContextWindowMiddleware(env.chat?.contextWindow),
      afterAgentMiddleware,
      // Innermost wrapModelCall — must stay last (see its header comment).
      modelInputSnapshotMiddleware,
    ],
  });

  return { agent, systemPrompt };
}

// ---------------------------------------------------------------------------
// Sub-agent agent — a spawn_sub_agent dispatch's own agent run. Built fresh
// per run (never cached), same rationale as buildTaskAgent above: its
// complete_task tool and system prompt are specific to one task. Unlike
// buildTaskAgent it:
//   - its tool set is config-driven via tool-config.ts's getSubAgentToolIds()
//     (defaultInclude.subAgent), filtered from the same candidate pool
//     buildChatAgent draws from (STATIC_CHAT_TOOLS, wiki write tools,
//     shell_exec, MCP tools) — NOT the fixed read-only allowlist this used
//     to be. ask_user and spawn_sub_agent are hard-excluded by
//     getSubAgentToolIds() itself regardless of config: ask_user's
//     interrupt() has nothing watching to resume it in a sub-agent run
//     (hangs, not just risky), and spawn_sub_agent has no nesting-depth
//     guard, so allowing it would let a sub-agent spawn another unbounded.
//     getSubAgentToolIds()'s default-seed values reproduce this file's old
//     hardcoded SUB_AGENT_TOOLS membership exactly, so an unedited
//     config.yaml changes nothing about today's behavior.
//   - filters by boundName (tool-config.ts's toBoundMatchKeys()), the same
//     conversion tool-access.middleware.ts uses, since getSubAgentToolIds()
//     returns display ids (colon form) but MCP tools bind under boundName
//     (double-underscore form).
//   - now goes through the same toolAccessMiddleware Chat/Autonomous use —
//     previously this had no tool-access middleware at all, relying
//     entirely on the hardcoded array for scoping. Safe to reuse here even
//     though buildSubAgentAgent has no per-run "thread" customization
//     concept: tool-access.middleware.ts's dynamic thread_id read is a
//     no-op pass-through when absent, and this filter has already narrowed
//     the tools array to the config-driven sub-agent set before that
//     middleware ever runs.
//   - now carries createRecursionGuardMiddleware too, configured in "throw"
//     escalation mode (see recursion-guard.middleware.ts) instead of the
//     interrupt()-based mode Chat/Task use — nothing can resume an
//     interrupt() in a sub-agent run, so every trigger (step count,
//     stagnation, or a long unbroken tool-call streak) stops the run and
//     reports back to the parent via a thrown StagnationLimitError instead.
//     The smaller hard env.agent.subAgentRecursionLimit ceiling remains a
//     second, independent backstop underneath it. Carries the Active Skill
//     state channel plus the skill-gating middlewares so use_skill works
//     here: a loaded skill's `tools:` (skill-gated MCP tools) and the
//     Skill-Scoped Tools bind exactly as in chat. The built-in gated tools
//     (create-workspace/create-project) still aren't in this tool list.
// See docs/superpowers/specs/2026-09-09-sub-agent-tooling-design.md §3 and
// docs/superpowers/specs/2026-09-13-tool-settings-redesign-design.md §6.
// ---------------------------------------------------------------------------
// Extracted out of buildSubAgentAgent so the candidate pool is directly
// unit-testable (e.g. "get_tool_key is in here") without a live provider —
// buildSubAgentAgent itself has no injectable-provider seam the way
// buildTaskAgent does via task-execution.ts's deps.buildTaskAgent.
export function buildSubAgentToolCandidates(
  task: Task,
  workspaceScope: TaskWorkspaceScope | undefined,
  // Deliberately the real inferred return type of loadMcpTools(), not the
  // wider (ServerTool | ClientTool)[] — that union's ServerTool member is
  // Record<string, unknown>, which collapses every element's .name to
  // unknown once mixed into this array, breaking the name-based filter in
  // buildSubAgentAgent below.
  mcpTools: Awaited<ReturnType<typeof loadMcpTools>>,
) {
  return [
    ...STATIC_CHAT_TOOLS,
    makeGetToolKeyTool(workspaceScope?.workspaceContext.location),
    ...buildSkillTools(workspaceSkills(task.workspaceId)),
    ...buildSkillScopedTools(),
    ...buildWikiWriteTools(),
    makeShellExecTool(workspaceScope?.workspaceContext.location, {
      autoApprove: workspaceScope?.workspaceContext.autoApproveShell,
    }),
    ...mcpTools,
  ];
}

// Extracted out of buildSubAgentAgent, same rationale as
// buildSubAgentToolCandidates below — directly unit-testable without a live
// provider. MCP tools bypass allowedBoundNames entirely (issue #408):
// getSubAgentToolIds() no longer gates them, so they're included whenever
// they're in the candidate pool (mcpBoundNames) UNLESS a config.yaml entry
// explicitly set `defaultInclude.subAgent: false` for that specific tool
// (excludedMcpBoundNames) — real per-call visibility is decided by
// createMcpToolDiscoveryMiddleware instead. Every non-MCP candidate keeps
// going through allowedBoundNames exactly as before.
export function resolveSubAgentTools<T extends { name: unknown }>(
  candidatePool: T[],
  mcpTools: { name: unknown }[],
  allowedBoundNames: Set<string>,
  excludedMcpBoundNames: Set<string>,
): T[] {
  const mcpBoundNames = new Set(mcpTools.map((t) => t.name as string));
  return candidatePool.filter(
    (t) =>
      allowedBoundNames.has(t.name as string) ||
      (mcpBoundNames.has(t.name as string) && !excludedMcpBoundNames.has(t.name as string)),
  );
}

// Extracted out of buildSubAgentAgent, same rationale as
// buildSubAgentToolCandidates above — directly unit-testable (e.g.
// "AfterAgentMiddleware is not in here") without a live provider.
// afterAgentMiddleware is deliberately absent: a Sub-Agent Task's Run never
// triggers it (see ADR-0063, GLOSSARY.md § Sub-Agent Task) — not because
// it's disabled per-call, but because this factory never builds an agent
// with it wired in at all.
export function buildSubAgentMiddleware(options: {
  recursionLimit: number;
  hasDelivered: () => boolean;
  // The same mcpTools array buildSubAgentAgent passes through to
  // buildSubAgentToolCandidates() — needed here too so
  // createMcpToolDiscoveryMiddleware can resolve a Discovered display id back
  // to its real bound tool object (issue #408). Defaults to [] so existing
  // call sites/tests that don't care about MCP tools need no change.
  mcpTools?: ClientTool[];
}) {
  return [
    contentBlockSanitizerMiddleware,
    createRecursionGuardMiddleware({
      recursionLimit: options.recursionLimit,
      warnThreshold: env.agent?.recursionWarnThreshold ?? 0.75,
      loopGuard: env.agent?.loopGuard,
      escalationMode: 'throw',
      hasDelivered: options.hasDelivered,
    }),
    createHistoryCompactionMiddleware(env.chat?.contextWindow, env.chat?.historyCompaction),
    createContextWindowMiddleware(env.chat?.contextWindow),
    // Declare the activeSkill state channel use_skill writes to, and apply
    // the same gating chat does — see this builder's header comment.
    skillGatedToolsMiddleware,
    skillScopedToolsMiddleware,
    toolAccessMiddleware,
    createMcpToolDiscoveryMiddleware(options.mcpTools ?? []),
    createSkillGatedMcpToolsMiddleware(options.mcpTools ?? []),
    leakedToolCallMiddleware,
    ambientContextMiddleware,
    toolErrorRecoveryMiddleware,
  ];
}

// Return type deliberately not annotated as ChatAgent — that alias is
// pinned to buildChatAgent's exact 5-entry middleware tuple, and this
// builder's middleware array is a different (shorter) tuple, so
// createAgent()'s overload resolution produces a structurally different
// (but compatible) type here. Consumers needing an agent type only rely on
// stream-handler.ts's looser structural AgentWithGraph interface.
export async function buildSubAgentAgent(
  task: Task,
  roleConfig: RoleConfig,
  workspaceScope?: TaskWorkspaceScope,
  hooks?: TaskAgentHooks,
) {
  const llm = createProvider(roleConfig.provider, roleConfig.model);

  const taskBlock = buildTaskContextBlock(
    { title: task.title, description: task.description, outcome: task.outcome },
    false,
  );
  const baseBlock = workspaceScope
    ? `${buildWorkspaceContextBlock(workspaceScope.workspaceContext)}\n\n${taskBlock}`
    : taskBlock;
  const contextBlock = roleConfig.systemPrompt
    ? `${baseBlock}\n\n${roleConfig.systemPrompt}`
    : baseBlock;
  const systemPrompt = buildSystemPrompt(getAgentInstructions(), contextBlock);

  // Config-driven tool set (see this function's own header comment) — the
  // same candidate pool buildChatAgent draws from, filtered down to
  // getSubAgentToolIds()'s resolved set. Filtering by boundName (via
  // toBoundMatchKeys()) since MCP tools bind under that form, not their
  // display id.
  //
  // MCP tools are a deliberate exception (issue #408): getSubAgentToolIds()
  // stops gating them entirely — they pass through unconditionally, same as
  // in buildChatAgent/buildWorkspaceChatAgent/buildTaskAgent, with real
  // per-call visibility decided by createMcpToolDiscoveryMiddleware instead
  // of this build-time filter. An explicit `defaultInclude.subAgent: false`
  // override for a specific MCP tool is still a hard opt-out —
  // getExplicitlySubAgentExcludedIds() is the one remaining place that's
  // checked for them, since they no longer go through getSubAgentToolIds()'s
  // normal allow-by-default check at all.
  const mcpTools = await loadMcpTools(workspaceScope?.workspaceContext.location);
  const candidatePool = buildSubAgentToolCandidates(task, workspaceScope, mcpTools);
  const allowedBoundNames = toBoundMatchKeys(getSubAgentToolIds());
  const excludedMcpBoundNames = toBoundMatchKeys(getExplicitlySubAgentExcludedIds());
  const tools = resolveSubAgentTools(
    candidatePool,
    mcpTools,
    allowedBoundNames,
    excludedMcpBoundNames,
  );

  // Backs the recursion guard's hasDelivered check (see
  // recursion-guard.middleware.ts, ADR-0062) — set the moment complete_task
  // is accepted, before forwarding to the caller's own onAccepted hook
  // (task-execution.ts's completeTaskBox), so that hook's contract is
  // completely unchanged.
  let delivered = false;
  const completeTaskTool = makeCompleteTaskTool(task.id, {
    onAccepted: (call) => {
      delivered = true;
      hooks?.onTaskComplete?.(call);
    },
  });

  const agent = createAgent({
    model: llm,
    // completeTaskTool listed before the ...tools spread deliberately —
    // createAgent's overloaded, const-generic tools param fails TS's
    // overload resolution when a single element trails a spread here
    // (though the identical pattern is fine elsewhere in this file with
    // more/longer spreads around it); order has no runtime effect either way.
    tools: [completeTaskTool, ...tools],
    systemPrompt,
    checkpointer: getCheckpointer(),
    middleware: buildSubAgentMiddleware({
      recursionLimit: resolveRunBudget('subAgent').llmCalls,
      hasDelivered: () => delivered,
      mcpTools,
    }),
  });

  return { agent, systemPrompt };
}
