import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Command } from '@langchain/langgraph';
import { logger, serializeError } from '../config/logger.js';
import { env, type AnyProviderConfig, type RoleConfig } from '../config/env.js';
import { getThreadStore, type ThreadStore } from '../services/thread-store.js';
import {
  getWorkspaceStore,
  isSubAgentTask,
  scopeUnchanged,
  type FailureReason,
  type Task,
  type TaskQueueEntry,
  type TaskRun,
  type Workspace,
  type WorkspaceStore,
} from '../services/workspace-store.js';
import { setActiveSseWriter, getActiveSseWriter, type SseWriter } from './active-sse-writer.js';
import { registerTaskAbort, getTaskAbort, clearTaskAbort } from './active-task-abort.js';
import {
  pipeEvents,
  finalizeTurn,
  recoverThrownInterrupt,
  drainAndRecordWikiUpdates,
  extractPartialAssistantState,
} from './stream-handler.js';
import { applyPersistedSseEvents } from './persisted-sse-events.js';
import { classifyChatError } from './error-classification.js';
import {
  buildTaskAgent,
  buildSubAgentAgent,
  type WorkspaceChatContext,
  type ChatAgent,
} from './chat-agent.js';
import type { StagnationLimitError } from './recursion-guard.middleware.js';
import type { MalformedToolCallError } from './leaked-tool-call.middleware.js';
import { getProviderQueue } from '../services/provider-queue.js';
import { formatCallerLabel } from '../services/caller-identity.js';
import { renderCacheLedger } from '../services/mcp-tool-cache.js';
import { resolveProviderConfig, createProvider } from '../services/provider-factory.js';
import { buildWorkspaceContext } from './workspace-chat-stream-handler.js';
import {
  loadTaskState,
  writeTaskFile,
  listWorkspaceTaskFiles,
  formatTaskFileTimestamp,
  cloneEmptyTaskState,
  type TaskState,
} from '../services/task-file.js';
import { generateTaskGoal, generateHandoffNotes } from './task-file-generators.js';
import { summarizeExhaustedRun } from './exhausted-run-summarizer.js';
import {
  recordAssistantStart,
  finalizeAssistant,
  failAssistant,
  recordTaskRunMarker,
  mirrorPendingTaskPrompts,
  type TaskRunMarkerRun,
} from './thread-message-writer.js';
import { buildRunKickoff, type PreviousRun } from './task-context.js';
import { deliverSubAgentCompletion } from './sub-agent-notification.js';
import { getHeadCommit } from '../services/workspace-git.js';
import {
  recordTaskProgress,
  getGroupContext,
  type SiblingProgressContext,
} from '../services/task-progress.js';
import {
  resolveTurnModel,
  startTurnObservability,
  clearAmbientRunnableConfig,
  type TurnObservability,
} from './turn-observability.js';
import type { CompleteTaskCall } from './tools/complete-task.tool.js';
import type { HandOffTaskCall } from './tools/hand-off-task.tool.js';
import type { BlockOnUserActionCall } from './tools/block-on-user-action.tool.js';
import { getWakeupStore } from '../services/wakeup-store.js';
import { getWakeupRegistry } from '../services/wakeup-registry.js';
import { endThreadTurn, runOnceThreadFree } from './pending-thread-turns.js';
import { broadcast } from '../services/broadcast.js';
import { resolveRunBudget } from './run-budget.js';

export type QueueEntryWithTask = TaskQueueEntry & { task: Task };

interface WorkspaceScope {
  workspace: Workspace;
  workspaceContext: WorkspaceChatContext;
}

// Task runs always use the default provider. classifyChatError() needs its
// type, not its name — resolved inside a try because this runs on the failure
// path, where a misconfigured default provider must not throw a second time
// (the run itself resolves it through resolveTurnModel(), which does throw).
function defaultProviderType(): AnyProviderConfig['type'] | undefined {
  try {
    return resolveProviderConfig(env.defaultProvider).type;
  } catch {
    return undefined;
  }
}

const FINISHED_RUN: ReadonlySet<TaskRun['status']> = new Set(['done', 'failed', 'cancelled']);

// How far back run history looks for the previous runs a kickoff lists —
// the kickoff shows at most 4, this just leaves headroom for unfinished or
// transcript-less rows interleaved with them.
const RUN_HISTORY_WINDOW = 20;

// Finished earlier runs of this task that have a transcript to read, newest
// first — what the kickoff message lists and read_task_run can open.
function previousRunsOf(store: WorkspaceStore, entry: QueueEntryWithTask): PreviousRun[] {
  return store
    .listTaskRuns(entry.taskId, { limit: RUN_HISTORY_WINDOW })
    .filter((r) => r.id !== entry.id && FINISHED_RUN.has(r.status) && r.threadId !== null)
    .map((r) => ({
      id: r.id,
      runNumber: r.runNumber,
      status: r.status,
      startedAt: r.startedAt,
      summary: r.summary,
    }));
}

// The workspace's shared chat thread, where a workspace task's run markers
// are copied so the user sees task activity (and a link to the run) from
// the chat they already watch. Minted the same way the workspace chat tab
// would if the workspace has never been chatted in.
function ensureWorkspaceChatThread(
  store: WorkspaceStore,
  threadStore: ThreadStore,
  workspace: Workspace,
): string {
  if (workspace.threadId) return workspace.threadId;
  const threadId = randomUUID();
  store.patchWorkspace(workspace.id, { threadId });
  threadStore.upsertThreadOnFirstMessage(threadId, workspace.name, 'workspace-chat');
  return threadId;
}

// Closes out a run's Task File: reads back the final taskState from the
// graph's own checkpoint (identical to the pre-run state by construction
// whenever no mutation happened, and the up-to-date one otherwise), records
// this run's already-decided outcome summary (reused verbatim — ADR-0036,
// no new LLM call for Task Outcome), generates Handoff Notes (a genuinely
// new call — ADR-0036), and writes the result. Called from every terminal
// branch except pause (which isn't terminal). Every step here is wrapped so
// a failure never surfaces as a run failure — same posture as
// recordTaskProgress's own "never block the task's own completion". See
// docs/superpowers/specs/2026-10-21-workspace-task-files-design.md §3.
export async function finishTaskFile(
  task: Task,
  agentForState: { agent?: ChatAgent; config?: { configurable: { thread_id: string } } },
  filePath: string,
  fallbackState: TaskState,
  outcomeSummary: string,
  provider: string | undefined,
  model: string | undefined,
): Promise<void> {
  try {
    let state = fallbackState;
    if (agentForState.agent && agentForState.config) {
      try {
        const graphState = await agentForState.agent.graph.getState(agentForState.config);
        const fromGraph = (graphState.values as { taskState?: TaskState }).taskState;
        if (fromGraph) state = fromGraph;
      } catch (err) {
        logger.warn('task-execution: failed to read back taskState from graph checkpoint', {
          taskId: task.id,
          err: serializeError(err),
        });
      }
    }

    state = { ...state, outcome: outcomeSummary };

    const taskContext = {
      title: task.title,
      description: task.description,
      outcome: task.outcome,
      plan: task.plan,
    };
    try {
      const handoffModel = createProvider(provider, model);
      const resolvedProvider = provider ?? env.defaultProvider;
      const resolvedModel = model ?? '';
      state = {
        ...state,
        handoff: await generateHandoffNotes(handoffModel, resolvedProvider, resolvedModel, {
          task: taskContext,
          state,
        }),
      };
    } catch (err) {
      logger.warn('task-execution: failed to build a model for Handoff Notes generation', {
        taskId: task.id,
        err: serializeError(err),
      });
    }

    await writeTaskFile(filePath, state, { taskId: task.id, title: task.title });
  } catch (err) {
    logger.warn('task-execution: failed to finish Task File', {
      taskId: task.id,
      filePath,
      err: serializeError(err),
    });
  }
}

// Builds a Narrowed Retry's condensed "what was already tried" summary
// over its predecessor Exhausted Run — called only when isNarrowedRetry is
// true. Persisting the result (setQueueEntryRetryContext) is the caller's
// job, not this function's, so a test-injected replacement doesn't also
// have to reimplement that side effect. Degrades silently on any failure
// (including a provider that can no longer be built): a missing condensed
// summary just means a plainer kickoff, not a failed run. See ADR-0056,
// GLOSSARY.md § Narrowed Retry.
export async function buildNarrowedRetryContext(
  store: WorkspaceStore,
  threadStore: ThreadStore,
  task: Task,
  previousRuns: PreviousRun[],
  { provider, model }: { provider: string | undefined; model: string | undefined },
): Promise<string | undefined> {
  const predecessor = previousRuns[0] ? store.getTaskRun(previousRuns[0].id) : null;
  if (!predecessor?.threadId || !predecessor.failureReason) return undefined;
  try {
    const retryModel = createProvider(provider, model);
    const condensed = await summarizeExhaustedRun(
      threadStore,
      retryModel,
      provider,
      model,
      predecessor,
    );
    return condensed ?? undefined;
  } catch (err) {
    logger.warn('task-execution: failed to build a model for the Narrowed Retry summary', {
      taskId: task.id,
      err: serializeError(err),
    });
    return undefined;
  }
}

export interface ExecuteTaskDeps {
  // Test-only seam — buildTaskAgent() calls the real createProvider()/
  // createAgent() machinery, which a unit test driving a fake event stream
  // cannot exercise directly. Defaults to the real implementation.
  buildTaskAgent?: typeof buildTaskAgent;
  // Test-only seam, same rationale as buildTaskAgent above — used instead
  // of it for an origin: 'agent' (sub-agent) run.
  buildSubAgentAgent?: typeof buildSubAgentAgent;
  // Test-only seam — finishTaskFile() makes a real createProvider()/model
  // call (Handoff Notes generation) a unit test driving a fake event stream
  // cannot exercise directly. Defaults to the real implementation.
  finishTaskFile?: typeof finishTaskFile;
  // Test-only seam, same rationale as finishTaskFile above — used to build
  // a Narrowed Retry's condensed summary.
  buildNarrowedRetryContext?: typeof buildNarrowedRetryContext;
}

// Runs one automated task to completion (or to a waiting_on_user pause).
// Called by the scheduler as its TaskExecutor — see task-scheduler.ts. Never
// throws: every failure path ends the task queue entry as 'failed' rather
// than propagating, so a bug here can never wedge tick()/wake().
export async function executeTask(
  entry: QueueEntryWithTask,
  deps: ExecuteTaskDeps = {},
): Promise<void> {
  const buildAgent = deps.buildTaskAgent ?? buildTaskAgent;
  const buildSubAgent = deps.buildSubAgentAgent ?? buildSubAgentAgent;
  const finishFileImpl = deps.finishTaskFile ?? finishTaskFile;
  const buildNarrowedRetryContextImpl = deps.buildNarrowedRetryContext ?? buildNarrowedRetryContext;
  // The real finishTaskFile already catches everything internally, but a
  // test (or any future caller) injecting a different implementation via
  // ExecuteTaskDeps.finishTaskFile must not be able to break that guarantee
  // — closing out a Task File is always best-effort, never something that
  // can fail the run it's attached to.
  const finishFile: typeof finishTaskFile = async (...args) => {
    try {
      await finishFileImpl(...args);
    } catch (err) {
      logger.warn('task-execution: finishTaskFile threw, ignoring', {
        taskId: args[0].id,
        err: serializeError(err),
      });
    }
  };
  const { task } = entry;
  const store = getWorkspaceStore();
  const threadStore = getThreadStore();

  // Registered as early as possible so a Cancel/Pause/Take-over click can
  // never land before there's anything to abort — see active-task-abort.ts.
  const controller = registerTaskAbort(entry.id);

  let threadId: string;
  let workspaceScope: WorkspaceScope | undefined;
  // The workspace chat thread a workspace task's run markers are copied
  // into — null for an Inbox task, which has no shared chat surface.
  let mirrorThreadId: string | null = null;
  // HEAD at run start, captured once a workspace is resolved below — null
  // for an Inbox task (no workspace.location to read) or an unborn-HEAD
  // repo. Read by recordTaskProgress() at every terminal branch below to
  // diff against the HEAD at completion. NOTE: origin='agent' sub-agent
  // tasks run concurrently against the same workspace.location (see
  // dequeueNext()'s scope-lock exemption), so this diff can race a
  // concurrently-running sibling's own commits in that repo — an accepted,
  // documented limitation (see workspace-git.ts's own comment on this). See
  // docs/superpowers/specs/2026-10-15-shared-task-progress-record-design.md.
  let startSha: string | null = null;
  // Every run executes in its own 'task' thread, minted on the run's first
  // start and stored on its queue row. A row that already has one is
  // continuing (a HITL answer, a user Resume, or a crash-recovery retry)
  // and must reuse it: its LangGraph checkpoint lives there. See
  // docs/superpowers/specs/2026-09-26-cron-task-triggers-design.md §3.
  const isNewRun = entry.threadId === null;
  const runNumber = store.getTaskRun(entry.id)?.runNumber ?? 1;

  try {
    if (task.workspaceId) {
      const workspace = store.getWorkspace(task.workspaceId);
      if (!workspace) {
        throw new Error(`Task ${task.id} references missing workspace ${task.workspaceId}`);
      }
      const workspaceContext = await buildWorkspaceContext(workspace);
      workspaceScope = { workspace, workspaceContext };
      mirrorThreadId = ensureWorkspaceChatThread(store, threadStore, workspace);
      startSha = await getHeadCommit(workspace.location);
    }
    if (entry.threadId !== null) {
      threadId = entry.threadId;
    } else {
      threadId = randomUUID();
      threadStore.upsertThreadOnFirstMessage(threadId, `${task.title} — run #${runNumber}`, 'task');
      store.setQueueEntryThread(entry.id, threadId);
      // A Scope Snapshot of the task as of THIS run's kickoff — the
      // unchanged-scope test an Exhaustion Streak/Cap decision compares a
      // later attempt against. Captured once, on a fresh run only (not on a
      // HITL/crash-recovery resume of this same row). See ADR-0056,
      // GLOSSARY.md § Scope Snapshot.
      store.setQueueEntryScopeSnapshot(entry.id, task.title, task.description);
    }
  } catch (err) {
    logger.error('task-execution: thread resolution failed', {
      taskId: task.id,
      err: serializeError(err),
    });
    store.setQueueEntrySummary(entry.id, 'Failed to resolve an execution thread.');
    store.completeQueueEntry(entry.id, 'failed');
    if (isSubAgentTask(task)) {
      await deliverSubAgentCompletion(task, 'failed', 'Failed to resolve an execution thread.');
    }
    clearTaskAbort(entry.id);
    return;
  }

  // buildWorkspaceContext() (above) defaults cachedResources to
  // workspace.threadId's ledger, which is wrong here: a task run executes
  // in its own per-run thread, never the workspace chat thread (see
  // api/AGENTS.md's "never run a task in a shared thread"), and threadId
  // wasn't resolved yet at that call anyway. Override it now that it is.
  if (workspaceScope) {
    workspaceScope.workspaceContext.cachedResources = renderCacheLedger(threadId);
  }

  // A Task File only exists for a workspace-scoped task — a workspace-less
  // ("inbox") task has no workspace.location to write one into — and never
  // for a Sub-Agent Task (origin: 'agent'), which is explicitly excluded
  // both from getting its own file and from appearing in any other task's
  // Previous Tasks list (the latter falls out automatically, since
  // listWorkspaceTaskFiles only ever sees files that exist on disk). See
  // docs/superpowers/specs/2026-10-21-workspace-task-files-design.md,
  // GLOSSARY.md § Task Files.
  const taskFileEligible = Boolean(workspaceScope) && !isSubAgentTask(task);

  // Everything below claims threadId's per-thread mutex (active-sse-writer.ts)
  // and actually streams — wrapped in a closure and run via
  // runOnceThreadFree() rather than inline, so a thread that's already busy
  // defers instead of racing a second concurrent agent.streamEvents() call
  // against the same LangGraph checkpoint thread_id, which can lose a parked
  // interrupt. Since every run has its own thread, only a run continuing in
  // a thread that's still being written to (e.g. a sub-agent completion
  // notification landing in a waiting parent run) can hit this; it no
  // longer contends with the workspace chat. See pending-thread-turns.ts.
  // A new run starts from a clean slate: the plan's steps (the user's own
  // checklist) all go back to unchecked, and any stale resume answer is
  // dropped — it belonged to a checkpoint in an earlier run's thread. The
  // task's description and outcome (its standing instructions and goal) are
  // never touched.
  let runTask = task;
  if (isNewRun) {
    const resetPlan = task.plan?.some((s) => s.done)
      ? task.plan.map((s) => ({ ...s, done: false }))
      : undefined;
    if (resetPlan || task.resumeAnswer) {
      runTask =
        store.patchTask(task.id, {
          ...(resetPlan ? { plan: resetPlan } : {}),
          ...(task.resumeAnswer ? { resumeAnswer: null } : {}),
        }) ?? task;
    }
  }
  const previousRuns = previousRunsOf(store, entry);
  // Computed once, synchronously, before provider/model resolve — only a
  // fresh Run (isNewRun) can be a Narrowed Retry; a HITL/crash resume of
  // the same row continues the same Run, not a new one. See ADR-0056,
  // GLOSSARY.md § Narrowed Retry.
  const exhaustionStreak = isNewRun ? store.exhaustionStreaks([task.id]).get(task.id) : undefined;
  const isNarrowedRetry =
    exhaustionStreak !== undefined &&
    exhaustionStreak.length === 1 &&
    scopeUnchanged(task, exhaustionStreak);
  const markerRun: TaskRunMarkerRun = {
    runThreadId: threadId,
    runNumber,
    triggerSource: entry.triggerSource,
  };
  // Every marker/lifecycle event lands in the run's own thread, and is
  // copied to the workspace chat for a workspace task.
  const markerThreads = mirrorThreadId ? [threadId, mirrorThreadId] : [threadId];
  const recordMarker = (
    phase: 'start' | 'end',
    outcome?: 'done' | 'failed' | 'waiting_on_user' | 'cancelled' | 'blocked' | 'handed_off',
    summary?: string | null,
  ): void => {
    for (const target of markerThreads) {
      recordTaskRunMarker(
        threadStore,
        target,
        randomUUID(),
        task.id,
        task.title,
        phase,
        outcome,
        markerRun,
        summary,
        task.description,
      );
    }
  };

  const runClaimed = async (): Promise<void> => {
    // Diagnostic for the "task shows running but nothing ever happens" class
    // of bug: this is the one line that proves runOnceThreadFree() actually
    // invoked this closure, as opposed to it still sitting queued in
    // pending-thread-turns.ts waiting for a drainPendingTurns() that never
    // comes. Cheap enough to leave in permanently.
    logger.info('task-execution: claimed thread, starting run', { taskId: task.id, threadId });

    // No live SSE connection drives this run (the scheduler invoked it, not
    // an HTTP request) — this sink only matters as (a) the concurrency mutex
    // workspace-chat-stream-handler.ts checks via getActiveSseWriter, and (b)
    // a forwarding shim for the rare case a client is already watching this
    // exact thread's own active writer slot (there isn't a general broadcast
    // mechanism today — see the design doc's scope note). By construction,
    // runOnceThreadFree() only ever invokes this closure once the thread is
    // confirmed free, so previousWriter should always read undefined here —
    // kept as a harmless defensive no-op rather than removed.
    // Captured before we claim the slot below — looking this up dynamically
    // inside the closure would return `sink` itself once registered, causing
    // unbounded self-recursion on every event.
    const previousWriter = getActiveSseWriter(threadId);
    const sink: SseWriter = applyPersistedSseEvents(
      (event) => {
        previousWriter?.(event);
      },
      threadStore,
      threadId,
    );
    setActiveSseWriter(threadId, sink);

    let finalOutcome:
      'done' | 'failed' | 'waiting_on_user' | 'cancelled' | 'blocked' | 'handed_off' = 'failed';
    // Hoisted above the try block (rather than declared inside it) so the
    // catch block below can still reach them to clean up a mid-stream failure
    // — mirroring failAssistant's role in the interactive chat/workspace-chat
    // handlers (marks the streaming row 'error' and sweeps any tool_call rows
    // this turn left 'pending' to 'interrupted').
    let msgId: string | undefined;
    let turnSentAt: string | undefined;
    // Also hoisted (see above) — needed by the catch block's GraphInterrupt
    // branch to re-query checkpoint state and re-dispatch a HITL prompt after
    // a mid-stream throw, the same way the graceful (non-throwing) path does.
    let agent: ChatAgent | undefined;
    let config: { configurable: { thread_id: string; workspaceId?: string } } | undefined;
    // number | null (not | undefined) to match recordAssistantStart's return
    // type and finalizeTurn/dispatchHitlPrompt's own assistantSeq param type.
    let assistantSeq: number | null = null;
    // This run's observability trace (#132), and the error it is closed
    // with — both hoisted so the finally block below can close it whichever
    // branch the run ends in.
    let turnObs: TurnObservability | undefined;
    let traceError: string | null = null;
    // This run's Task File, if taskFileEligible — set just before buildAgent
    // is called below, and read back by finishTaskFile() in every terminal
    // branch (hoisted here, not declared inside the try, for the same
    // reason agent/config are: the catch block needs it too).
    let taskFileScope: { filePath: string; state: TaskState } | undefined;
    // Also hoisted (see above) — finishTaskFile() in the catch block's
    // branches needs these to build its own Handoff Notes model, the same
    // provider/model this run's own agent was built with.
    let provider: string | undefined;
    let model: string | undefined;

    try {
      recordMarker('start');
      // Fires for every run that actually starts, including one that
      // immediately pauses (blocked) or aborts mid-stream — distinct from
      // the dependency-blocked pending -> blocked transition, which never
      // reaches executeTask() at all and so never fires this.
      for (const target of markerThreads) {
        broadcast({ type: 'task_started', threadId: target, taskId: task.id });
      }
      drainAndRecordWikiUpdates(sink, threadStore, threadId);

      // Filled only by an *accepted* complete_task call — the tool itself
      // decides acceptance (it rejects the first "done" while plan steps are
      // unchecked; see complete-task.tool.ts) and reports it through
      // onTaskComplete. A boxed value rather than a bare `let` — TS's
      // control-flow narrowing can't see the reassignment happening inside
      // the callback, so a bare variable would narrow to `null` at the check
      // below. Last accepted call wins.
      const completeTaskBox: { current: CompleteTaskCall | null } = { current: null };
      // Same boxed-value pattern as completeTaskBox, for an accepted
      // hand_off_task call — see hand-off-task.tool.ts.
      const handOffBox: { current: HandOffTaskCall | null } = { current: null };
      // Same boxed-value pattern, for an accepted block_on_user_action call
      // — see block-on-user-action.tool.ts and ADR-0059.
      const blockBox: { current: BlockOnUserActionCall | null } = { current: null };

      // A task normally runs on the default provider, resolved to a
      // concrete model up front so the agent that runs, the trace, and the
      // cost-rate lookup in finalizeTurn all agree on it — unless the task
      // itself is pinned to a provider/model (see
      // docs/superpowers/specs/2026-10-14-task-model-switching-design.md),
      // in which case that takes precedence. A pin naming a provider no
      // longer configured falls back to the default rather than failing
      // the run — same handling a legacy task with no pin gets. An
      // origin='agent' (sub-agent) run instead resolves through its Role
      // (ADR-0049: a Role's own provider/model, or the system default when
      // unset — never the parent thread's). `role` was already validated
      // against the configured Roles at dispatch time
      // (spawn-sub-agent.tool.ts), so a missing Role here means it was
      // deleted after dispatch but before this run started — a genuine
      // run-time failure (thrown, caught by this closure's own catch block
      // below, which already handles Sub-Agent Task notification
      // for every other thrown-error case), not one to silently recover from.
      let roleConfig: RoleConfig | undefined;
      if (isSubAgentTask(runTask)) {
        roleConfig = env.agent.roles[runTask.role ?? ''];
        if (!roleConfig) {
          throw new Error(`Role "${runTask.role}" no longer exists.`);
        }
        try {
          ({ provider, model } = resolveTurnModel(roleConfig.provider, roleConfig.model));
        } catch (err) {
          logger.warn(
            `Sub-agent task ${task.id}'s role "${runTask.role}" has a provider/model that is ` +
              `no longer configured — falling back to the system default: ` +
              `${err instanceof Error ? err.message : String(err)}`,
          );
          ({ provider, model } = resolveTurnModel(env.defaultProvider));
        }
      } else if (task.provider && task.model) {
        try {
          ({ provider, model } = resolveTurnModel(task.provider, task.model));
        } catch (err) {
          logger.warn(
            `Task ${task.id}'s pinned provider/model (${task.provider}/${task.model}) is no ` +
              `longer configured — falling back to the system default: ` +
              `${err instanceof Error ? err.message : String(err)}`,
          );
          ({ provider, model } = resolveTurnModel(env.defaultProvider));
        }
      } else {
        ({ provider, model } = resolveTurnModel(env.defaultProvider));
      }

      // The Narrowed Retry's condensed summary of what the prior Exhausted
      // Run already tried/ruled out — generated here (not in enqueueTask(),
      // which is synchronous and can't call a model) and persisted so it's
      // never regenerated. See ADR-0056, GLOSSARY.md § Narrowed Retry.
      const retryContext = isNarrowedRetry
        ? await buildNarrowedRetryContextImpl(store, threadStore, task, previousRuns, {
            provider,
            model,
          })
        : undefined;
      if (retryContext) store.setQueueEntryRetryContext(entry.id, retryContext);

      if (taskFileEligible) {
        const relPath =
          runTask.taskFilePath ??
          path.join('.hashbrown', 'tasks', `${formatTaskFileTimestamp(new Date())}-${task.id}.md`);
        if (!runTask.taskFilePath) {
          runTask = store.patchTask(task.id, { taskFilePath: relPath }) ?? runTask;
        }
        const absPath = path.join(workspaceScope!.workspace.location, relPath);

        const { state, historyGap } = await loadTaskState(absPath);
        const previousTasks = (
          await listWorkspaceTaskFiles(workspaceScope!.workspace.location, task.id)
        ).map((t) => `${t.taskId}: ${t.outcome}`);
        state.previousTasks = previousTasks;

        try {
          const goalModel = createProvider(provider, model);
          state.goal = await generateTaskGoal(goalModel, provider, model, {
            task: {
              title: task.title,
              description: task.description,
              outcome: task.outcome,
              plan: task.plan,
            },
            previousTasks,
          });
        } catch (err) {
          logger.warn('task-execution: failed to build a model for Task Goal generation', {
            taskId: task.id,
            err: serializeError(err),
          });
        }

        // A genuinely new run always gets its own fresh segment; a
        // continuing run reuses its last one — unless there isn't one yet
        // (e.g. a history gap on a continuing run), in which case it still
        // needs somewhere to record that gap.
        if (isNewRun || state.notes.length === 0) state.notes.push([]);
        const segment = state.notes[state.notes.length - 1]!;
        if (historyGap) {
          segment.push(
            'History could not be read — the previous Task File was missing or unreadable.',
          );
        }

        try {
          await writeTaskFile(absPath, state, { taskId: task.id, title: task.title });
        } catch (err) {
          logger.warn('task-execution: failed to write Task File before run start', {
            taskId: task.id,
            filePath: absPath,
            err: serializeError(err),
          });
        }

        taskFileScope = { filePath: absPath, state };
      }

      const taskCompleteHook = {
        onTaskComplete: (call: CompleteTaskCall) => {
          completeTaskBox.current = call;
        },
        onHandOff: (call: HandOffTaskCall) => {
          handOffBox.current = call;
        },
        onBlockOnUserAction: (call: BlockOnUserActionCall) => {
          blockBox.current = call;
        },
      };
      // buildSubAgentAgent's result isn't typed as ChatAgent (it carries a
      // structurally different, shorter middleware tuple — see its own
      // header comment in chat-agent.ts), but both it and buildTaskAgent
      // build via the identical createAgent() call underneath, so the
      // externally-consumed shape (streamEvents()/graph.getState(), all
      // this file ever touches) is the same at runtime regardless of which
      // middleware tuple was passed. See stream-handler.ts's AgentWithGraph.
      const built = isSubAgentTask(runTask)
        ? ((await buildSubAgent(
            runTask,
            roleConfig!,
            workspaceScope ? { workspaceContext: workspaceScope.workspaceContext } : undefined,
            taskCompleteHook,
          )) as unknown as { agent: ChatAgent; systemPrompt: string })
        : await buildAgent(
            runTask,
            provider,
            model,
            workspaceScope ? { workspaceContext: workspaceScope.workspaceContext } : undefined,
            taskCompleteHook,
            {
              runId: entry.id,
              hasPreviousRun: previousRuns.length > 0,
              hadHitlInterrupt: entry.pauseReason === 'chat',
            },
            taskFileScope ? { filePath: taskFileScope.filePath } : undefined,
          );
      agent = built.agent;
      turnObs = startTurnObservability({
        threadId,
        taskId: task.id,
        provider,
        model,
        source: 'task-run',
        systemPrompt: built.systemPrompt,
      });

      config = {
        configurable: {
          thread_id: threadId,
          ...(workspaceScope ? { workspaceId: workspaceScope.workspace.id } : {}),
        },
      };
      msgId = randomUUID();
      turnSentAt = new Date().toISOString();
      const startedAt = Date.now();
      assistantSeq = recordAssistantStart(
        threadStore,
        threadId,
        msgId,
        turnSentAt,
        provider,
        model,
      );

      // A resume_answer set by the /hitl route's task re-enqueue branch means
      // this run continues a previously-interrupted checkpoint — consumed
      // (cleared) here so a later re-enqueue for a *different* pause doesn't
      // accidentally replay a stale answer.
      const resumeAnswer = runTask.resumeAnswer;
      if (resumeAnswer) {
        store.patchTask(task.id, { resumeAnswer: null });
      }
      let siblingContext: SiblingProgressContext | null = null;
      try {
        siblingContext = getGroupContext(task);
      } catch (err) {
        logger.error('task-execution: getGroupContext failed, degrading to no sibling context', {
          taskId: task.id,
          err: serializeError(err),
        });
      }
      const kickoff = buildRunKickoff({
        title: task.title,
        resume: entry.pausedAt !== null,
        runNumber,
        siblingContext,
        triggerSource: entry.triggerSource,
        scheduledFor: entry.scheduledFor,
        previousRuns,
        handoffNotes: taskFileScope?.state.handoff || undefined,
        retryContext,
      });
      // A resumed run's Command({ resume }) continues the exact interrupted
      // checkpoint, which already has this run's correct taskState from
      // before the pause (every mutation writes through immediately) — no
      // need to re-seed it there. The plain-message branch seeds it
      // explicitly since that's a fresh top-level invoke() input — a
      // reducer-backed channel's TS-inferred input type is required, not
      // optional, regardless of runtime defaulting (see
      // task-file-state.middleware.ts), so a run with no Task File passes
      // the bare empty default instead of omitting the key.
      const input = resumeAnswer
        ? new Command({ resume: resumeAnswer })
        : {
            messages: [{ role: 'human', content: kickoff }],
            taskState: taskFileScope ? taskFileScope.state : cloneEmptyTaskState(),
          };

      // Local consts — msgId/turnSentAt/agent/config are outer `let`s just
      // assigned above, but TS can't carry that narrowing into an async
      // closure passed to withSlot() (it could in principle run after a later
      // reassignment), so it widens them back to their unnarrowed types inside
      // the closure.
      const resolvedMsgId = msgId;
      const resolvedTurnSentAt = turnSentAt;
      const resolvedAgent = agent;
      const resolvedConfig = config;
      const resolvedTurnObs = turnObs;

      const { content, thoughtContent, finalSegmentId, hadToolCall } =
        await getProviderQueue().withSlot(
          provider,
          'async',
          async () => {
            const rawStream = clearAmbientRunnableConfig({ taskId: task.id, threadId }, () =>
              resolvedAgent.streamEvents(
                input,
                resolvedTurnObs.attach({
                  ...resolvedConfig,
                  version: 'v2',
                  // The framework's Backstop, sized from the Run Budget (the
                  // Loop Guard is what actually enforces the budget — see
                  // ADR-0080). A Sub-Agent Task's Run gets its own, smaller
                  // one (see ADR-0062).
                  recursionLimit: isSubAgentTask(runTask)
                    ? resolveRunBudget('subAgent').backstop
                    : resolveRunBudget().backstop,
                  signal: controller.signal,
                  context: {
                    provider,
                    model,
                    afterAgentEnabled: undefined,
                  },
                }),
              ),
            );
            return pipeEvents(
              sink,
              resolvedMsgId,
              rawStream,
              threadStore,
              threadId,
              resolvedTurnSentAt,
            );
          },
          {
            signal: controller.signal,
            caller: {
              threadId,
              kind: 'task',
              label: formatCallerLabel(
                'task',
                workspaceScope ? `${workspaceScope.workspace.name} — ${task.title}` : task.title,
              ),
            },
          },
        );
      const { interrupted } = await finalizeTurn(
        sink,
        threadStore,
        agent,
        threadId,
        finalSegmentId,
        startedAt,
        content,
        thoughtContent,
        hadToolCall,
        turnSentAt,
        assistantSeq,
        null,
        // The handler and resolved provider/model are what make finalizeTurn
        // compute, price and persist this turn's metrics (#132); the provider
        // also lets its Ollama empty-response check apply to task runs.
        turnObs.obsHandler,
        provider,
        model,
        task.id,
        // completeTaskBox is already populated by now — complete_task's tool
        // body (which fires onTaskComplete) runs inside the stream that
        // pipeEvents fully drained before this call, above (see
        // complete-task.tool.integration.test.ts). When it's set, this run's
        // own outcome is already decided; a pending interrupt finalizeTurn
        // finds in the shared thread's checkpoint state past this point is
        // not this run's to dispatch as a live prompt — see finalizeTurn's
        // own comment on discardInterrupt.
        Boolean(completeTaskBox.current),
      );

      if (completeTaskBox.current) {
        finalOutcome = completeTaskBox.current.outcome;
        store.setQueueEntrySummary(entry.id, completeTaskBox.current.summary);
        store.completeQueueEntry(entry.id, completeTaskBox.current.outcome);
        if (workspaceScope) {
          await recordTaskProgress({
            task,
            workspace: workspaceScope.workspace,
            outcome: completeTaskBox.current.outcome,
            summary: completeTaskBox.current.summary,
            startSha,
          });
        }
        if (isSubAgentTask(task)) {
          await deliverSubAgentCompletion(
            task,
            completeTaskBox.current.outcome,
            completeTaskBox.current.summary,
            threadId,
          );
        }
        if (taskFileScope) {
          await finishFile(
            task,
            { agent, config },
            taskFileScope.filePath,
            taskFileScope.state,
            completeTaskBox.current.summary,
            provider,
            model,
          );
        }
      } else if (handOffBox.current) {
        // The agent called hand_off_task — ended cooperatively after an
        // ask_user interrupt and the user asking it to stop, with its own
        // summary. Distinct from the stall branch below, and from
        // completeTaskBox's 'done'/'failed': see ADR-0054.
        finalOutcome = 'handed_off';
        store.setQueueEntrySummary(entry.id, handOffBox.current.summary);
        store.setQueueEntryHandoffReason(entry.id, 'agent_requested');
        store.completeQueueEntry(entry.id, 'handed_off');
        if (workspaceScope) {
          await recordTaskProgress({
            task,
            workspace: workspaceScope.workspace,
            outcome: 'handed_off',
            summary: handOffBox.current.summary,
            startSha,
          });
        }
        if (isSubAgentTask(task)) {
          await deliverSubAgentCompletion(task, 'handed_off', handOffBox.current.summary, threadId);
        }
        if (taskFileScope) {
          await finishFile(
            task,
            { agent, config },
            taskFileScope.filePath,
            taskFileScope.state,
            handOffBox.current.summary,
            provider,
            model,
          );
        }
      } else if (blockBox.current) {
        // The agent called block_on_user_action — the task's only remaining
        // blocker is something only the user can do, and no further in-run
        // action (including ask_user) would help. Distinct Hand-Off Cause
        // from hand_off_task's 'agent_requested': see ADR-0059,
        // GLOSSARY.md's Externally-Blocked Hand-Off.
        finalOutcome = 'handed_off';
        store.setQueueEntrySummary(entry.id, blockBox.current.note);
        store.setQueueEntryHandoffReason(entry.id, 'awaiting_user_action');
        store.completeQueueEntry(entry.id, 'handed_off');
        // Cancel any wake-up pending on the owning Workspace's chat thread —
        // this is what actually stops the workspace from spawning fresh
        // tasks against the same dead end on every later check-in, rather
        // than trusting a future turn to notice and hold back on its own.
        // A thread holds at most one pending wake-up at a time (DB unique
        // index), so getPending() is the exact lookup, not a filtered list.
        // Route through the registry, not the store, so the in-process
        // timer is cleared too — see cancel-wakeup.tool.ts's own call for
        // the same pattern.
        const blockedThreadId = workspaceScope?.workspace.threadId ?? null;
        if (blockedThreadId) {
          const pendingWakeup = getWakeupStore().getPending(blockedThreadId);
          if (pendingWakeup) {
            getWakeupRegistry().cancel(pendingWakeup.id, 'externally_blocked_handoff');
          }
        }
        if (workspaceScope) {
          await recordTaskProgress({
            task,
            workspace: workspaceScope.workspace,
            outcome: 'handed_off',
            summary: blockBox.current.note,
            startSha,
          });
        }
        if (isSubAgentTask(task)) {
          await deliverSubAgentCompletion(task, 'handed_off', blockBox.current.note, threadId);
        }
        if (taskFileScope) {
          await finishFile(
            task,
            { agent, config },
            taskFileScope.filePath,
            taskFileScope.state,
            blockBox.current.note,
            provider,
            model,
          );
        }
      } else if (interrupted) {
        // Unreachable for origin='agent' rows in practice — a sub-agent's
        // tool list never includes ask_user (see buildSubAgentAgent), so it
        // has no way to trigger a LangGraph interrupt(). Left as ordinary
        // task behavior rather than special-cased, since there is no
        // sub-agent-flavored notion of "waiting" to deliver a notification
        // about.
        finalOutcome = 'waiting_on_user';
        // Parks the queue row rather than closing it out — see
        // parkQueueEntryForHitl()'s own comment: keeping the row alive at
        // its original queue position is what lets the eventual resume
        // (workspace-chat.route.ts's /hitl task branch) avoid the
        // queue-position starvation a fresh enqueueTask() call would cause.
        store.parkQueueEntryForHitl(entry.id);
        if (mirrorThreadId) mirrorPendingTaskPrompts(threadStore, threadId, mirrorThreadId);
      } else {
        // The agent stopped without calling complete_task or ask_user — e.g.
        // it trailed off, or hit GraphRecursionError inside pipeEvents/
        // finalizeTurn. This is exactly the bug #87 exists to fix: never leave
        // the task stuck in 'running'.
        finalOutcome = 'failed';
        // Preserve whatever the agent's own last message actually said
        // rather than always discarding it for the canned explanation —
        // falls back to the canned message only when there's nothing
        // usable (see docs/superpowers/specs/2026-11-01-handed-off-run-outcome-design.md §3.2).
        const stoppedSummary = content.trim()
          ? content.trim()
          : 'Stopped without completing the task (ran out of steps or produced no final action).';
        store.setQueueEntrySummary(entry.id, stoppedSummary);
        store.completeQueueEntry(entry.id, 'failed');
        if (workspaceScope) {
          await recordTaskProgress({
            task,
            workspace: workspaceScope.workspace,
            outcome: 'failed',
            summary: stoppedSummary,
            startSha,
          });
        }
        if (isSubAgentTask(task)) {
          await deliverSubAgentCompletion(task, 'failed', stoppedSummary, threadId);
        }
        if (taskFileScope) {
          await finishFile(
            task,
            { agent, config },
            taskFileScope.filePath,
            taskFileScope.state,
            stoppedSummary,
            provider,
            model,
          );
        }
      }
    } catch (err) {
      // Distinguish "this catch fired because a Cancel/Pause/Take-over
      // aborted the stream" from a genuine failure by checking the abort
      // registry's own signal, not by string-matching err.name (there's no
      // reliable precedent in this codebase for what @langchain/core throws
      // on abort).
      const abortEntry = getTaskAbort(entry.id);
      const wasAborted = abortEntry?.controller.signal.aborted ?? false;
      const intent = wasAborted ? abortEntry?.intent : null;

      // Recovers the segment id/partial content pipeEvents was mid-way through
      // when it threw (see stream-handler.ts's PipeEventsError), used by both
      // the genuine-failure and aborted-run branches below.
      const partialState =
        msgId !== undefined ? extractPartialAssistantState(err, msgId) : undefined;

      // Shared terminal bookkeeping for "this run ends in a real failure" —
      // used by the generic catch-all AND the GraphInterrupt branch's own
      // safety-net fallback, so neither leaves the queue entry stuck.
      const finishFailedRun = async (
        notifyMessage: string,
        summary = notifyMessage,
        // Only the StagnationLimitError branch below ever passes this —
        // every other failure path omits it, leaving the parent
        // notification's wording unchanged. See GLOSSARY.md § Task Runs
        // (Loop-Guard Exhaustion), ADR-0062.
        failureReason?: FailureReason,
      ): Promise<void> => {
        finalOutcome = 'failed';
        store.setQueueEntrySummary(entry.id, summary);
        store.completeQueueEntry(entry.id, 'failed');
        if (workspaceScope) {
          await recordTaskProgress({
            task,
            workspace: workspaceScope.workspace,
            outcome: 'failed',
            summary,
            startSha,
          });
        }
        if (isSubAgentTask(task)) {
          await deliverSubAgentCompletion(task, 'failed', notifyMessage, threadId, failureReason);
        }
        if (taskFileScope) {
          await finishFile(
            task,
            { agent, config },
            taskFileScope.filePath,
            taskFileScope.state,
            summary,
            provider,
            model,
          );
        }
      };

      // Shared by both Exhausted-Run failure branches below: if this Run
      // was already the one allowed Narrowed Retry (isNarrowedRetry) and it
      // hits the same kind of hard limit again with unchanged scope, the
      // Exhaustion Cap settles it as a Handed-Off Run instead of a second
      // plain failure. See ADR-0056, GLOSSARY.md § Exhaustion Cap.
      const finishExhaustedRun = async (
        failureReason: 'out_of_steps' | 'turn_overflow',
        notifyMessage: string,
        summary = notifyMessage,
      ): Promise<void> => {
        store.setQueueEntryFailureReason(entry.id, failureReason);
        if (!isNarrowedRetry) {
          await finishFailedRun(notifyMessage, summary);
          return;
        }
        finalOutcome = 'handed_off';
        store.setQueueEntrySummary(entry.id, summary);
        store.setQueueEntryHandoffReason(entry.id, 'exhaustion_cap');
        store.completeQueueEntry(entry.id, 'handed_off');
        if (workspaceScope) {
          await recordTaskProgress({
            task,
            workspace: workspaceScope.workspace,
            outcome: 'handed_off',
            summary,
            startSha,
          });
        }
        if (isSubAgentTask(task)) {
          await deliverSubAgentCompletion(task, 'handed_off', summary, threadId);
        }
        if (taskFileScope) {
          await finishFile(
            task,
            { agent, config },
            taskFileScope.filePath,
            taskFileScope.state,
            summary,
            provider,
            model,
          );
        }
      };

      // Same string interactive chat closes an aborted turn's trace with.
      if (intent) traceError = 'Stopped.';

      if (intent === 'cancel') {
        logger.info('task-execution: run cancelled', { taskId: task.id });
        finalOutcome = 'cancelled';
        store.setQueueEntrySummary(entry.id, 'Run cancelled by the user.');
        store.completeQueueEntry(entry.id, 'cancelled');
        // A cancelled sub-agent still counts as a completion for its siblings'
        // remainingCount — nothing else would ever clear it (design's Out-of-
        // scope note only says there's no new *cancellation UX*, not that a
        // cancelled origin='agent' row skips notification entirely).
        if (isSubAgentTask(task)) {
          await deliverSubAgentCompletion(task, 'cancelled', undefined, threadId);
        }
        // Cancel and take-over (below) both extend Task File coverage
        // beyond what recordTaskProgress tracks today (it skips both) — a
        // deliberate divergence from the grilling session, not a bug.
        if (taskFileScope) {
          await finishFile(
            task,
            { agent, config },
            taskFileScope.filePath,
            taskFileScope.state,
            'Run cancelled by the user.',
            provider,
            model,
          );
        }
      } else if (intent === 'pause') {
        logger.info('task-execution: run paused', { taskId: task.id });
        finalOutcome = 'blocked';
        store.parkQueueEntry(entry.id);
      } else if (intent === 'take-over') {
        logger.info('task-execution: run taken over', { taskId: task.id });
        finalOutcome = 'cancelled';
        store.setQueueEntrySummary(entry.id, 'Run taken over by the user.');
        store.detachQueueEntry(entry.id);
        if (taskFileScope) {
          await finishFile(
            task,
            { agent, config },
            taskFileScope.filePath,
            taskFileScope.state,
            'Run taken over by the user.',
            provider,
            model,
          );
        }
      } else if ((err as Error).name === 'GraphInterrupt') {
        // The graceful (non-throwing) path handles an interrupt by reading it
        // off state returned from pipeEvents/finalizeTurn — but LangGraph can
        // also raise it as a thrown GraphInterrupt mid-stream, which pipeEvents
        // forwards as a PipeEventsError preserving `.name` (see
        // stream-handler.ts). recoverThrownInterrupt recovers the same way
        // every other turn handler (chat, workspace chat, wiki chat, headless
        // notifications) does — see that function's own comment.
        logger.info('task-execution: run interrupted (thrown GraphInterrupt)', { taskId: task.id });
        const recovered =
          partialState && turnSentAt !== undefined && agent && config
            ? await recoverThrownInterrupt(
                err,
                sink,
                threadStore,
                threadId,
                partialState.segmentId,
                turnSentAt,
                assistantSeq,
                null,
                task.id,
              )
            : null;
        if (recovered?.interrupted) {
          finalOutcome = 'waiting_on_user';
          // Parks the row rather than closing it — see parkQueueEntryForHitl()'s
          // own comment (same reasoning as the graceful branch above).
          store.parkQueueEntryForHitl(entry.id);
          if (mirrorThreadId) mirrorPendingTaskPrompts(threadStore, threadId, mirrorThreadId);
        } else {
          // recovered === {interrupted: false, reason: ...} means
          // recoverThrownInterrupt's own failAssistant/dispatchHitlPrompt
          // already marked the row 'error' for a specific, known cause —
          // recovered === null means the hoisting guard above never even
          // ran it (effectively unreachable: agent/config/turnSentAt are
          // all assigned well before the stream starts). Either way, the
          // queue entry still needs closing out — but the two known causes
          // get their own message instead of one generic string covering
          // both, so the board card actually says what went wrong.
          const failureSummary =
            recovered?.reason === 'no_interrupt_in_state'
              ? 'Lost the approval prompt — the checkpoint had no pending interrupt right after the pause.'
              : recovered?.reason === 'persist_failed'
                ? `Could not save the approval prompt: ${recovered.detail ?? 'unknown database error'}`
                : 'Failed to record the approval prompt.';
          if (!recovered) {
            logger.error('task-execution: recoverThrownInterrupt guard never ran', {
              taskId: task.id,
            });
          }
          traceError = failureSummary;
          await finishFailedRun(failureSummary);
        }
        // A thrown GraphInterrupt that doesn't end in a real waiting_on_user
        // pause is always a bug, not an ordinary failure — the approval
        // prompt the user needed to answer is gone. One distinctly-named,
        // greppable line for this whole class of bug, whichever of the
        // causes above produced it.
        if (finalOutcome !== 'waiting_on_user') {
          logger.error(
            'task-execution: GraphInterrupt did not produce a waiting_on_user pause — treating as failure',
            { taskId: task.id, reason: recovered?.reason ?? 'recovery_guard_failed' },
          );
        }
      } else if ((err as Error).name === 'StagnationLimitError') {
        // Thrown by the loop guard (recursion-guard.middleware.ts) in "throw"
        // escalation mode — sub-agent runs have no interrupt()-and-park path,
        // so this is how the run reports a stuck investigation back to its
        // parent instead of hanging. finishFailedRun already does everything
        // needed: records the summary, completes the queue entry as failed,
        // and (a Sub-Agent Task) notifies the parent via
        // deliverSubAgentCompletion — no new reporting code required.
        logger.info('task-execution: run stopped by the loop guard (stagnation limit)', {
          taskId: task.id,
          reason: (err as StagnationLimitError).reason,
        });
        traceError = (err as StagnationLimitError).summary;
        // Sub-agent-only (escalationMode: 'throw'); out of ADR-0056's
        // Exhaustion Streak/Cap scope entirely (never a board Task), and its
        // own distinct failure_reason — a Loop-Guard Exhaustion, not a
        // Stalled Run's "no detected reason" (see GLOSSARY.md § Task Runs,
        // ADR-0062). By the time this throws, the Run already got one
        // Delivery Nudge and still delivered nothing.
        store.setQueueEntryFailureReason(entry.id, 'loop_guard_exhausted');
        await finishFailedRun(
          (err as StagnationLimitError).summary,
          undefined,
          'loop_guard_exhausted',
        );
      } else if ((err as Error).name === 'MalformedToolCallError') {
        // Thrown by leaked-tool-call.middleware.ts when the model wrote a tool
        // call as text, was re-prompted once, and did it again. A Run that
        // failed for a diagnosed reason (a Malformed-Tool-Call Run, #479) — not
        // a Stalled Run's "no detected reason", and not an Exhausted Run, so it
        // never counts toward an Exhaustion Streak. Checked by name: a thrown
        // error can get rewrapped and lose its prototype chain.
        logger.info('task-execution: run stopped — model repeatedly wrote a tool call as text', {
          taskId: task.id,
          toolName: (err as MalformedToolCallError).toolName,
        });
        traceError = (err as Error).message;
        store.setQueueEntryFailureReason(entry.id, 'malformed_tool_call');
        await finishFailedRun((err as Error).message, undefined, 'malformed_tool_call');
      } else if ((err as Error).name === 'ContextBudgetExceededError') {
        // Thrown by boundaryAwareTrim's Turn Overflow recovery
        // (summary-boundary.ts) when even fully truncating the current
        // turn's tool output still doesn't fit the configured budget — an
        // Exhausted Run (failure_reason: 'turn_overflow'). Must not fall
        // through to the generic branch below: that one runs
        // classifyChatError and prefixes the summary with "Run failed: ",
        // losing this error's own distinct message. See ADR-0056.
        logger.info('task-execution: run stopped — context budget exceeded even after truncation', {
          taskId: task.id,
        });
        traceError = (err as Error).message;
        await finishExhaustedRun('turn_overflow', (err as Error).message);
      } else {
        finalOutcome = 'failed';
        const outOfSteps = (err as Error).name === 'GraphRecursionError';
        const classified = classifyChatError(err, defaultProviderType());
        // category/elapsedMs are here specifically so an 'interrupted'
        // classification (LangGraph's own framework-level abort — see
        // error-classification.ts's classifyFrameworkAbort) is correlatable
        // after the fact: how soon after the turn started it fired is the
        // one signal available to narrow down what aborted the run's
        // signal, since the thrown error itself carries no further detail.
        logger.error('task-execution: run failed', {
          taskId: task.id,
          category: classified.category,
          elapsedMs: turnSentAt !== undefined ? Date.now() - Date.parse(turnSentAt) : undefined,
          err: serializeError(err),
        });
        traceError = outOfSteps
          ? 'Ran out of steps before completing this task.'
          : classified.message;
        // Preserve whatever partial text the agent actually produced before
        // running out of steps, rather than always discarding it for the
        // canned explanation — same rule as the graceful stall branch above
        // (see docs/superpowers/specs/2026-11-01-handed-off-run-outcome-design.md §3.2).
        // traceError itself stays the fixed diagnostic string; only the
        // user-facing Run summary and chat-row text change.
        const partialContent = partialState?.content.trim();
        const failureSummary = outOfSteps
          ? partialContent || traceError
          : `Run failed: ${classified.message}`;
        if (partialState && turnSentAt !== undefined) {
          if (outOfSteps) {
            finalizeAssistant(
              threadStore,
              threadId,
              partialState.segmentId,
              partialContent || 'Ran out of steps before completing this task.',
              '',
              turnSentAt,
              null,
            );
          } else {
            failAssistant(
              threadStore,
              threadId,
              partialState.segmentId,
              partialState.content,
              turnSentAt,
              partialState.thoughtContent,
              classified.message,
              classified.category,
            );
          }
        }
        if (outOfSteps) {
          // An Exhausted Run (failure_reason: 'out_of_steps') — see
          // ADR-0056.
          await finishExhaustedRun(
            'out_of_steps',
            (err as Error)?.message ?? 'Run failed.',
            failureSummary,
          );
        } else {
          store.setQueueEntryFailureReason(entry.id, 'other');
          await finishFailedRun((err as Error)?.message ?? 'Run failed.', failureSummary);
        }
      }

      // For an aborted run (any of the three intents), the streaming
      // assistant row is still mid-turn — close it out the same way a
      // genuine failure does, or it stays stuck "in progress" in the thread
      // UI forever.
      if (intent && partialState && turnSentAt !== undefined) {
        failAssistant(
          threadStore,
          threadId,
          partialState.segmentId,
          partialState.content,
          turnSentAt,
          partialState.thoughtContent,
        );
      }
    } finally {
      // Guarded: a failed trace write must never skip the thread release
      // below (endThreadTurn) — this function never throws.
      try {
        await turnObs?.end(traceError);
      } catch (err) {
        logger.error('task-execution: failed to close run trace', {
          taskId: task.id,
          err: serializeError(err),
        });
      }
      // Read the summary back from the store rather than threading a new
      // hoisted variable through every finalOutcome assignment branch above
      // — by this point every branch has already called
      // store.setQueueEntrySummary() (or left it unset, e.g. the 'blocked'
      // pause branch, which legitimately has no summary).
      const finalSummary = store.getTaskRun(entry.id)?.summary ?? null;
      recordMarker('end', finalOutcome, finalSummary);
      // Single choke point for the live-events broadcast (see
      // docs/superpowers/specs/2026-09-23-live-event-broadcast-design.md) —
      // finalOutcome is already assigned by every branch above (both the
      // graceful try-block outcomes and all five catch-block cases), so this
      // covers every run without touching any of those branches themselves.
      // 'blocked' (a user-initiated pause, not a HITL wait) deliberately
      // broadcasts neither event: the task_queue_update from wake() already
      // reflects it, and there's no thread-side content to react to.
      for (const target of markerThreads) {
        if (finalOutcome === 'waiting_on_user') {
          broadcast({ type: 'hitl_prompt', threadId: target, taskId: task.id });
        } else if (
          finalOutcome === 'done' ||
          finalOutcome === 'failed' ||
          finalOutcome === 'cancelled'
        ) {
          broadcast({
            type: 'task_completed',
            threadId: target,
            taskId: task.id,
            outcome: finalOutcome,
          });
        }
      }
      endThreadTurn(threadId);
      clearTaskAbort(entry.id);
    }
  };

  await runOnceThreadFree(threadId, runClaimed);
}
