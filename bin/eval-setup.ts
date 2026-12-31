import { env } from '../api/src/config/env.js';
import { askUserTool } from '../api/src/agents/tools/ask-user.tool.js';
import { makeShellExecTool } from '../api/src/agents/tools/shell-exec.tool.js';
import { uploadImageTool } from '../api/src/agents/tools/upload-image.tool.js';
import { wikiSearchTool } from '../api/src/agents/tools/wiki-search.tool.js';
import { wikiReadPageTool } from '../api/src/agents/tools/wiki-read-page.tool.js';
import { wikiLocateTool } from '../api/src/agents/tools/wiki-locate.tool.js';
import { wikiOrientTool } from '../api/src/agents/tools/wiki-orient.tool.js';
import { makeWikiCreatePageTool } from '../api/src/agents/tools/wiki-create-page.tool.js';
import { wikiLintTool } from '../api/src/agents/tools/wiki-lint.tool.js';
import { makeWikiUpdatePageTool } from '../api/src/agents/tools/wiki-update-page.tool.js';
import { makeWikiDeletePageTool } from '../api/src/agents/tools/wiki-delete-page.tool.js';
import { makeWikiAddCrossLinkTool } from '../api/src/agents/tools/wiki-add-cross-link.tool.js';
import { makeWikiRebaselineSourceTool } from '../api/src/agents/tools/wiki-rebaseline-source.tool.js';
import { wikiRegisterDomainTool } from '../api/src/agents/tools/wiki-register-domain.tool.js';
import { webFetchTool } from '../api/src/agents/tools/web-fetch.tool.js';
import { makeGetToolKeyTool } from '../api/src/agents/tools/get-tool-key.tool.js';
import { searchSkillsTool } from '../api/src/agents/tools/search-skills.tool.js';
import { useSkillTool } from '../api/src/agents/tools/use-skill.tool.js';
import { searchHarnessDocsTool } from '../api/src/agents/tools/search-harness-docs.tool.js';
import { rlmQueryTool } from '../api/src/agents/tools/rlm-query.tool.js';
import { searchThreadsTool } from '../api/src/agents/tools/search-threads.tool.js';
import { makeUpdateWidgetContentTool } from '../api/src/agents/tools/update-widget-content.tool.js';
import { makeHandOffTaskTool } from '../api/src/agents/tools/hand-off-task.tool.js';
import { makeBlockOnUserActionTool } from '../api/src/agents/tools/block-on-user-action.tool.js';
import { makeSearchMcpToolsTool } from '../api/src/agents/tools/search-mcp-tools.tool.js';
import { makeUseMcpToolsTool } from '../api/src/agents/tools/use-mcp-tools.tool.js';
import { MCP_CONTEXT_TOOLS } from '../api/src/agents/tools/mcp-context.tool.js';
import { makeCreateWorkspaceTool } from '../api/src/agents/tools/create-workspace.tool.js';
import { makeCreateProjectTool } from '../api/src/agents/tools/create-project.tool.js';
import { makeCreateTasksTool } from '../api/src/agents/tools/create-tasks.tool.js';
import { makeCompleteTaskTool } from '../api/src/agents/tools/complete-task.tool.js';
import { makeUpdatePlanTool } from '../api/src/agents/tools/update-plan.tool.js';
import { makeReadTaskRunTool } from '../api/src/agents/tools/read-task-run.tool.js';
import { makeWriteTaskNoteTool } from '../api/src/agents/tools/write-task-note.tool.js';
import { makeReadTaskNotesTool } from '../api/src/agents/tools/read-task-notes.tool.js';
import { listTasksTool } from '../api/src/agents/tools/list-tasks.tool.js';
import { getTaskOutcomeTool } from '../api/src/agents/tools/get-task-outcome.tool.js';
import { readWorkspaceTaskRunTool } from '../api/src/agents/tools/read-workspace-task-run.tool.js';
import { scheduleWakeupTool } from '../api/src/agents/tools/schedule-wakeup.tool.js';
import { cancelWakeupTool } from '../api/src/agents/tools/cancel-wakeup.tool.js';
import { searchConversationTool } from '../api/src/agents/tools/search-conversation.tool.js';
import { spawnSubAgentTool } from '../api/src/agents/tools/spawn-sub-agent.tool.js';
import { wikiCreateDomainTool } from '../api/src/agents/tools/wiki-create-domain.tool.js';
import { proposeFileMergeTool } from '../api/src/agents/tools/propose-file-merge.tool.js';
import { makeCreateAppSkillTool } from '../api/src/agents/tools/create-app-skill.tool.js';
import { makeEditAppSkillTool } from '../api/src/agents/tools/edit-app-skill.tool.js';
import { makeCreateWorkspaceSkillTool } from '../api/src/agents/tools/create-workspace-skill.tool.js';
import { makeEditWorkspaceSkillTool } from '../api/src/agents/tools/edit-workspace-skill.tool.js';
import { makeGetSkillSourceTool } from '../api/src/agents/tools/get-skill-source.tool.js';
import { makeCreateSkillArtifactTool } from '../api/src/agents/tools/create-skill-artifact.tool.js';
import { makeUpdateSkillArtifactTool } from '../api/src/agents/tools/update-skill-artifact.tool.js';
import { makeDeleteSkillArtifactTool } from '../api/src/agents/tools/delete-skill-artifact.tool.js';
import { makeTestSkillArtifactTool } from '../api/src/agents/tools/test-skill-artifact.tool.js';
import { makeReadSkillReferenceTool } from '../api/src/agents/tools/read-skill-reference.tool.js';
import { makeRunSkillScriptTool } from '../api/src/agents/tools/run-skill-script.tool.js';
import { buildWikiIngestionSystemPrompt } from '../api/src/agents/wiki-ingestion-system-prompt.js';
import { buildTaskContextBlock } from '../api/src/agents/task-context.js';
import { buildWorkspaceContextBlock } from '../api/src/agents/chat-agent.js';
import { buildSystemPrompt } from '../api/src/agents/system-prompt.js';
import { buildAmbientContext } from '../api/src/agents/ambient-context.js';
import { fakeGenerateImageTool, fakeN8nGetWorkflowDetailsTool } from './eval-fixtures.js';
import type { Suite } from '../lib/evaluations/src/index.js';

// Shared by bin/eval.ts and bin/eval-stream-trace.ts so the trace script sends
// the model byte-for-byte what the eval does — tool set and system prompt
// are assembled here once rather than copied into each script.

// The static built-in tool set the production chat agent binds (see
// api/src/agents/chat-agent.ts) — used to give tool-call eval scenarios the
// same choices the real agent has. MCP tools are excluded: they're
// dynamic/live-server-dependent, which would make the eval non-deterministic
// to run. fakeGenerateImageTool and fakeN8nGetWorkflowDetailsTool are
// eval-only fixtures (see eval-fixtures.ts) — never part of the production
// agent's tool set.
export const evalTools = [
  askUserTool,
  // Safe to bind here even though it can run real commands: tool-call and
  // tool-sequence scenarios only inspect response.tool_calls — the runner
  // never executes the bound tools (see invokeToolCallModel in runner.ts).
  // wakeupAvailable matches production chat: the sleep-guard refusal
  // (seeded in suites/agent-wait.yaml aw-003) names schedule_wakeup.
  makeShellExecTool(undefined, { wakeupAvailable: true }),
  uploadImageTool,
  wikiSearchTool,
  wikiReadPageTool,
  wikiLocateTool,
  wikiOrientTool,
  wikiLintTool,
  // Unrestricted (invoked without a thread, so no write scope applies) — the
  // eval runner only inspects proposed tool_calls against seeded turns
  // context, it never actually executes a tool, so this can't exercise the
  // write scope itself (that's what wwrite-005/006-010's seeded rejection
  // results are for).
  makeWikiCreatePageTool(),
  makeWikiUpdatePageTool(),
  makeWikiDeletePageTool(),
  makeWikiAddCrossLinkTool(),
  makeWikiRebaselineSourceTool(),
  wikiRegisterDomainTool,
  // Unlike every wiki tool above it in this list, wiki_create_domain is NOT
  // part of chat-agent.ts's STATIC_CHAT_TOOLS — its only production bind
  // site is the dedicated wiki-ingestion agent (wiki-ingestion-agent.ts's
  // buildWikiIngestionAgent()). Included here unconditionally anyway, same
  // reasoning as makeCreateTasksTool()/makeUpdatePlanTool() below: this
  // harness has one flat tool list with no per-agent scoping, and
  // suites/wiki-ingestion-agent.yaml (issue #276) needs it actually offered
  // to be meaningful. Never executed here, so its real registry.create()
  // call and filesystem scaffolding never run.
  wikiCreateDomainTool,
  webFetchTool,
  // Bound with a (never-written-to) placeholder location rather than
  // undefined, unlike shell_exec above: get_tool_key decides its schema
  // (whether filename is offered at all) at bind time, not per-call from
  // runtime.configurable the way create_tasks/other workspace-scoped tools
  // in this flat list do — there's no per-scenario way to vary that here,
  // so suites/get-tool-key.yaml's filename scenarios need it exposed
  // unconditionally. Same "flat superset, never executed for real"
  // reasoning as create_tasks above.
  makeGetToolKeyTool('eval-harness-workspace'),
  // Part of STATIC_CHAT_TOOLS in production (chat-agent.ts) but was missing
  // here — auto-eval round 1 of suites/tool-calling.yaml (2026-09-22)
  // against local/Lemonade/Ornith/Digital Ocean found all four models never
  // once mentioned search_skills among their own enumerated tool lists when
  // asked "what skills do you have," which only makes sense if it genuinely
  // wasn't bound. Confirmed against chat-agent.ts's STATIC_CHAT_TOOLS array
  // (line ~280), where searchSkillsTool is unconditionally included.
  searchSkillsTool,
  // Same "flat superset, never executed" reasoning as searchSkillsTool: the
  // runner only inspects response.tool_calls, so the global-singleton
  // instance is enough for suites/tool-calling.yaml's use_skill scenarios.
  useSkillTool,
  // Part of STATIC_CHAT_TOOLS in production but missing here until issue #454:
  // suites/tool-calling.yaml's tools-006/tools-007 asked the model to call (or
  // not call) a tool it was never offered, so three of four models fell back
  // to search_mcp_tools/search_conversation/wiki_locate and the "no call"
  // scenario passed vacuously. Same "flat superset, never executed" reasoning
  // as searchSkillsTool above.
  searchHarnessDocsTool,
  // The remaining STATIC_CHAT_TOOLS entries that were missing (issue #454
  // catalog audit; api/src/agents/eval-catalog-parity.test.ts now guards
  // this). suites/rlm.yaml references rlm_query; search_threads and
  // update_dashboard_widget_content are unreferenced today but are offered in
  // production chat, so a model choosing between tools should see them too.
  rlmQueryTool,
  searchThreadsTool,
  makeUpdateWidgetContentTool(),
  // Task-run-only in production (buildTaskAgent in chat-agent.ts), closed over
  // the running task's id — 'eval-task' is a placeholder, same as
  // makeUpdatePlanTool below. suites/task-hand-off.yaml references both;
  // before issue #454 they were never offered, so its scenarios could only
  // pass vacuously. disable_recurrence (buildTaskRecurrenceTools, bound only
  // for cron_repeat tasks) is deliberately left out: no suite references it.
  makeHandOffTaskTool('eval-task'),
  makeBlockOnUserActionTool('eval-task'),
  // Also part of STATIC_CHAT_TOOLS in production but never bound here
  // before issue #276's tool-catalog cross-reference found the gap — no
  // suite could offer either as an option. Safe to include unconditionally,
  // same reasoning as every other tool in this list: the runner never
  // executes a tool, only inspects response.tool_calls (invokeToolCallModel
  // in runner.ts) — search_conversation's real thread-store/threshold
  // lookup never runs here.
  searchConversationTool,
  // See searchConversationTool's comment immediately above — same
  // STATIC_CHAT_TOOLS bind site, same issue #276 gap. spawn_sub_agent's
  // nesting restriction (a sub-agent run can never call this tool, or
  // ask_user, itself) is enforced by getSubAgentToolIds() (tool-config.ts),
  // not by anything this flat eval tool list controls — already asserted
  // directly at that layer by tool-config.test.ts:188, and deliberately not
  // re-tested here (see suites/sub-agent-delegation.yaml's purpose field).
  spawnSubAgentTool,
  // Skill-gated in production (see chat-agent.ts's skillGatedToolsMiddleware).
  // create-workspace-project.yaml now exercises that real gating directly
  // via each scenario's `gatedSkill` field (see runner.ts and
  // docs/superpowers/specs/2026-08-27-skill-gated-tools-hardening-design.md)
  // — skill-gated-tools.middleware.test.ts still covers the middleware's
  // unit-level behavior on its own. Included here unconditionally, same as
  // every other tool in this list, so any suite/scenario can reference them
  // as an option regardless of whether it opts into gating.
  makeCreateWorkspaceTool(),
  makeCreateProjectTool(),
  // Same skill-gated reasoning as the two tools immediately above — see
  // resolve-file-conflict's own `tools` frontmatter field (issue #409).
  // Missing here through auto-eval round 1 of suites/file-conflict-resolution.yaml
  // (2026-10-12): all three OpenAI-compatible providers (Lemonade, Ornith,
  // Digital Ocean) correctly refused to call a tool absent from their own
  // `tools` schema and said so in prose ("I don't have access to a
  // `propose_file_merge` tool"); only local's looser Ollama tool-calling
  // path happened to emit the call anyway, which is what made the gap
  // visible instead of uniformly silent.
  proposeFileMergeTool,
  // Same skill-gated reasoning again, for create-skill's own tool family
  // (see create-skill's own `tools` frontmatter field) —
  // suites/create-skill.yaml needs all nine actually offered, via
  // gatedSkill: create-skill, to be meaningful.
  // Never executed here, so none of these touch a real SkillsManager or
  // workspace directory; runtime.configurable.workspaceId is simply absent
  // for any scenario that doesn't seed a simulatedWorkspace.
  makeCreateAppSkillTool(),
  makeEditAppSkillTool(),
  makeCreateWorkspaceSkillTool(),
  makeEditWorkspaceSkillTool(),
  makeGetSkillSourceTool(),
  makeCreateSkillArtifactTool(),
  makeUpdateSkillArtifactTool(),
  makeDeleteSkillArtifactTool(),
  makeTestSkillArtifactTool(),
  makeReadSkillReferenceTool(),
  makeRunSkillScriptTool(),
  // Workspace-scoped in production (buildWorkspaceScopedTools() in
  // chat-agent.ts) — bound in buildWorkspaceChatAgent/buildTaskAgent, never
  // buildChatAgent, unlike every other tool in this list which mirrors
  // STATIC_CHAT_TOOLS/buildGatedTools() (the plain-chat set). Included here
  // unconditionally anyway, same reasoning as searchSkillsTool above: this
  // harness has no separate workspace-scoped tool list, and
  // suites/task-creation.yaml (2026-09-22) is deliberately scoped to
  // workspace chat and needs create_tasks actually offered to be a
  // meaningful test — auto-eval round 1 against all four configured
  // providers found every model reasoning its way around the missing tool
  // (creating wiki pages, asking clarifying questions, checking for
  // existing tasks via shell_exec) rather than ever seeing create_tasks as
  // an option, confirming it genuinely wasn't bound.
  makeCreateTasksTool(),
  // Task-run-only in production (buildTaskAgent in chat-agent.ts), closed
  // over the running task's id. Included unconditionally for the same reason
  // as makeCreateTasksTool above: suites/task-plan-progress.yaml needs both
  // actually offered to be meaningful. 'eval-task' is a placeholder id —
  // tool-call/tool-sequence scenarios only inspect response.tool_calls and
  // never execute the tool, so no task with that id needs to exist.
  makeUpdatePlanTool('eval-task'),
  makeCompleteTaskTool('eval-task'),
  // Bound in real task runs only when a previous finished run exists; the
  // eval harness never executes tools, so its store lookups never run here.
  makeReadTaskRunTool('eval-task', 'eval-run'),
  // Bound in real task runs only when a Task File exists for the task
  // (buildTaskAgent's `...(taskFile ? [makeWriteTaskNoteTool(), ...] : [])`),
  // always as this same pair. Included here unconditionally for the same
  // reason as makeCreateTasksTool above: suites/scheduled-task-runs.yaml's
  // str-006/str-007 (issue #368) need read_task_notes actually offered to be
  // meaningful — confirmed the hard way, exactly like create_tasks's own
  // comment above: a real eval run had a model reason "read_task_notes isn't
  // among the tools available to this run" and fall back to read_task_run
  // instead, because this tool genuinely wasn't bound.
  makeWriteTaskNoteTool(),
  makeReadTaskNotesTool('eval-task'),
  // Workspace-chat-only in production (buildTaskVisibilityTools() in
  // chat-agent.ts). Included here unconditionally, same reasoning as
  // makeCreateTasksTool() above: suites/task-visibility.yaml needs all
  // three actually offered to be meaningful. The eval harness never
  // executes a tool (invokeToolCallModel in runner.ts only inspects
  // response.tool_calls), so none of their real workspace-store lookups
  // ever run here.
  listTasksTool,
  getTaskOutcomeTool,
  readWorkspaceTaskRunTool,
  // Bound in production chat and workspace chat (WAKEUP_TOOLS in
  // chat-agent.ts); suites/agent-wait.yaml needs them offered. Never
  // executed here, so no wake-up store or registry is needed.
  scheduleWakeupTool,
  cancelWakeupTool,
  // search_mcp_tools/use_mcp_tools (#408, ADR-0067) are bound alongside
  // STATIC_CHAT_TOOLS at all three of chat-agent.ts's agent-builder call
  // sites (buildChatAgent, buildWorkspaceChatAgent, buildTaskAgent) — unlike
  // the actual MCP tools they discover/grant, which the comment above
  // evalTools excludes for being dynamic/live-server-dependent, these two
  // are static, always-bound production tools with no live-server
  // dependency of their own (they read the local tool-config catalog, never
  // executed here per every other tool's reasoning in this list). Missing
  // here meant suites/mcp-tool-discovery.yaml's mtd-001/mtd-002 could never
  // actually pass — use_mcp_tools wasn't an offered option for the model to
  // call, and search_mcp_tools wasn't offered for mtd-002 to assert it
  // ISN'T followed by use_mcp_tools.
  // Never executed by the eval runner, so no live server is needed.
  ...MCP_CONTEXT_TOOLS,
  makeSearchMcpToolsTool(),
  makeUseMcpToolsTool(),
  fakeGenerateImageTool,
  // Eval-only fixture for suites/mcp-tool-cache.yaml — see its comment in
  // eval-fixtures.ts. Real MCP tools are excluded from this list (comment
  // above), but that suite needs a deterministic tool bound under this
  // exact boundName to test forceRefresh judgment against.
  fakeN8nGetWorkflowDetailsTool,
];

// "Now" for a suite that pins no simulatedNow. The live clock put a different
// timestamp in every run's prompt, so seeded runs could not be compared.
export const EVAL_DEFAULT_NOW = '2026-12-01T12:00:00.000Z';

// Builds the system prompt a suite's scenarios are run under: the harness
// prompt (plus any task/workspace context the suite simulates) with the
// ambient-context block spliced on, or undefined when the suite opts out.
//
// Suites can opt into a simulated "AGENT.md" instruction set
// (suite.simulatedUserInstructions — see suites/instruction-hierarchy.yaml)
// to exercise buildSystemPrompt()'s user-instructions branch, which no
// suite exercises by default (bin/eval.ts otherwise always passes no
// argument, harness-only, for reproducibility). Real config/AGENT.md
// content never reaches eval runs — only what's authored directly in
// suite YAML.
//
// suite.appliesHarnessSystemPrompt (default true) lets a suite opt OUT
// entirely — see suites/after-agent.yaml/thread-titles.yaml, whose
// scenarios model a different production code path (after-agent.ts,
// generateTitleHandler) that never attaches this prompt in real usage.
//
// suites/wiki-ingestion-agent.yaml (issue #276) needs a third option:
// appliesHarnessSystemPrompt: false only toggles "chat harness prompt" vs.
// "no system prompt at all," which is right for after-agent.ts/
// thread-titles.ts (genuinely bare model.invoke(prompt) calls, no system
// message) but wrong here — wiki-ingestion-agent.ts's
// buildWikiIngestionAgent() passes a real systemPrompt:
// buildWikiIngestionSystemPrompt() into createAgent(), plus
// ambientContextMiddleware same as chat. So this one suite is special-cased
// by id to attach that real production prompt instead of either
// alternative; appliesHarnessSystemPrompt: false still appears in its YAML
// for documentation/intent clarity, but this id check is what actually
// routes it.
export function buildEvalSystemPrompt(suite: Suite | null | undefined): string | undefined {
  const simulatedTask = suite?.suite.simulatedTask;
  const simulatedWorkspace = suite?.suite.simulatedWorkspace;
  const now = suite?.suite.simulatedNow ?? EVAL_DEFAULT_NOW;
  const baseSystemPrompt =
    suite?.suite.id === 'wiki-ingestion-agent'
      ? buildWikiIngestionSystemPrompt()
      : suite?.suite.appliesHarnessSystemPrompt === false
        ? undefined
        : buildSystemPrompt(
            suite?.suite.simulatedUserInstructions,
            // suite.simulatedTask (see suites/task-plan-progress.yaml) puts
            // the real task-run context block into the prompt, the same way
            // buildTaskAgent() does in production. suite.simulatedWorkspace
            // (see suites/workspace-chat-context.yaml, issue #248) does the
            // same for a workspace-chat turn via buildWorkspaceContextBlock()
            // instead — mutually exclusive with simulatedTask, since those
            // model two different production agent-builder call sites.
            simulatedTask
              ? buildTaskContextBlock({
                  title: simulatedTask.title,
                  description: simulatedTask.description ?? null,
                  outcome: simulatedTask.outcome ?? null,
                  plan: simulatedTask.plan ?? null,
                })
              : simulatedWorkspace
                ? buildWorkspaceContextBlock({
                    name: simulatedWorkspace.name,
                    location: simulatedWorkspace.location,
                    goal: simulatedWorkspace.goal ?? null,
                    description: simulatedWorkspace.description ?? null,
                    createdAt: simulatedWorkspace.createdAt ?? now,
                    systemPrompt: null,
                    wikiDomain: null,
                    taskFiles: [],
                    latestSummary: null,
                    olderSummaries: simulatedWorkspace.olderSummaries ?? [],
                  })
                : undefined,
          );
  // Splices in the same <ambient_context> block ambientContextMiddleware
  // appends on every real model call (api/src/agents/ambient-context.
  // middleware.ts) — bin/eval.ts builds the prompt directly rather than
  // through one of the 5 createAgent() sites that carry that middleware,
  // so without this every eval run was missing it entirely (issue #244's
  // eval gap). Rides the same appliesHarnessSystemPrompt gate: a suite
  // that opts out models a code path that never carries this middleware
  // in production either.
  const systemPrompt =
    baseSystemPrompt === undefined
      ? undefined
      : `${baseSystemPrompt}\n\n<ambient_context>\n${buildAmbientContext({
          timezone: env.timezone,
          now: new Date(now),
        })}\n</ambient_context>`;
  return systemPrompt;
}
