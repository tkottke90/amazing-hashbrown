import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import { configManager } from '../config/env.js';
import { bootObservability, getObservabilityStore } from '../services/observability.js';
import { bootThreadStore, getThreadStore, type ThreadStore } from '../services/thread-store.js';
import {
  WorkspaceStore,
  bootWorkspaceStore,
  getWorkspaceStore,
  type Task,
  type TaskQueueEntry,
} from '../services/workspace-store.js';
import {
  getActiveSseWriter,
  setActiveSseWriter,
  clearActiveSseWriter,
} from './active-sse-writer.js';
import { getTaskAbort, setAbortIntent, type AbortIntent } from './active-task-abort.js';
import { drainPendingTurns } from './pending-thread-turns.js';
import {
  executeTask,
  finishTaskFile,
  buildNarrowedRetryContext,
  type QueueEntryWithTask,
} from './task-execution.js';
import {
  loadTaskState,
  listWorkspaceTaskFiles,
  EMPTY_TASK_STATE,
  writeTaskFile,
  type TaskState,
} from '../services/task-file.js';
import type {
  buildTaskAgent,
  buildSubAgentAgent,
  TaskAgentHooks,
  TaskRunBinding,
} from './chat-agent.js';
import { makeCompleteTaskTool } from './tools/complete-task.tool.js';
import { makeHandOffTaskTool } from './tools/hand-off-task.tool.js';
import { makeBlockOnUserActionTool } from './tools/block-on-user-action.tool.js';
import { registerBroadcastClient, unregisterBroadcastClient } from '../services/broadcast.js';
import type { AppBroadcastEvent } from '@tkottke90/llm-common-types/chat';
import { bootWakeupStore, getWakeupStore } from '../services/wakeup-store.js';
import { bootWakeupRegistry } from '../services/wakeup-registry.js';
import { resolveRunBudget } from './run-budget.js';
import { MalformedToolCallError } from './leaked-tool-call.middleware.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RawEvent = Record<string, any>;

// Mirrors stream-handler.test.ts's stubAgent() — a plain object satisfying
// the structural shape executeTask()/pipeEvents()/finalizeTurn() actually
// use (streamEvents + graph.getState), not the real LangChain agent.
function fakeAgent(events: RawEvent[], interruptValue: Record<string, unknown> | null = null) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    streamEvents: (): AsyncIterable<any> => {
      async function* gen() {
        for (const e of events) yield e;
      }
      return gen();
    },
    graph: {
      getState: async () => ({
        tasks: interruptValue ? [{ interrupts: [{ value: interruptValue }] }] : [],
        config: { configurable: { checkpoint_id: 'cp-test' } },
      }),
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function fakeThrowingAgent(
  eventsBeforeThrow: RawEvent[],
  error: Error = new Error('simulated stream failure'),
) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    streamEvents: (): AsyncIterable<any> => {
      async function* gen() {
        for (const e of eventsBeforeThrow) yield e;
        throw error;
      }
      return gen();
    },
    graph: {
      getState: async () => ({
        tasks: [],
        config: { configurable: { checkpoint_id: 'cp-test' } },
      }),
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

// Mirrors fakeThrowingAgent, but the thrown error carries name:
// 'GraphInterrupt' — simulating LangGraph raising interrupt() as a thrown
// exception mid-stream rather than completing normally with it parked in
// checkpoint state. getState() reports interruptValue as the parked
// interrupt (or none, for the safety-net case where the name matches but
// no interrupt is actually found).
function fakeGraphInterruptAgent(
  eventsBeforeThrow: RawEvent[],
  interruptValue: Record<string, unknown> | null,
) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    streamEvents: (): AsyncIterable<any> => {
      async function* gen() {
        for (const e of eventsBeforeThrow) yield e;
        // recoverThrownInterrupt reads the interrupt value directly off this
        // thrown error (.interrupts) rather than re-querying checkpoint
        // state, so that's where the fake value needs to live now.
        throw Object.assign(new Error('Interrupted by shell_approval'), {
          name: 'GraphInterrupt',
          interrupts: interruptValue ? [{ value: interruptValue }] : [],
        });
      }
      return gen();
    },
    graph: {
      // Unused by the GraphInterrupt-thrown path these fake agents exercise
      // (recoverThrownInterrupt no longer calls getState() — see above), but
      // left in place in case any test using this factory ever reaches the
      // graceful finalizeTurn path too, which still needs it.
      getState: async () => ({
        tasks: interruptValue ? [{ interrupts: [{ value: interruptValue }] }] : [],
        config: { configurable: { checkpoint_id: 'cp-test' } },
      }),
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

// The generator aborts the real controller registered by executeTask's own
// registerTaskAbort() call and sets the intent, then throws — this
// sidesteps any ordering race between the test and that real call, since
// the abort registry entry only exists once executeTask itself creates it.
function fakeAbortingAgent(
  queueEntryId: string,
  intent: AbortIntent,
  eventsBeforeAbort: RawEvent[] = [],
) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    streamEvents: (): AsyncIterable<any> => {
      async function* gen() {
        for (const e of eventsBeforeAbort) yield e;
        const abortEntry = getTaskAbort(queueEntryId);
        if (!abortEntry) throw new Error('test setup error: no abort entry registered');
        setAbortIntent(queueEntryId, intent);
        // Simulates the actual AbortSignal firing (which is what would
        // reject/interrupt a real streamEvents() call mid-flight).
        abortEntry.controller.abort();
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      return gen();
    },
    graph: {
      getState: async () => ({
        tasks: [],
        config: { configurable: { checkpoint_id: 'cp-test' } },
      }),
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

// Checks options.signal.aborted the moment streamEvents() is invoked, rather
// than yielding first — mimics a real controller that was already aborted
// *before* the deferred run started (see the thread-mutex serialization
// describe block below), unlike fakeAbortingAgent which aborts mid-stream.
function fakePreAbortedAgent() {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    streamEvents: (_input: unknown, options: { signal?: AbortSignal }): AsyncIterable<any> => {
      async function* gen() {
        if (options.signal?.aborted) {
          throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        }
        // Only reached if this fake is ever used with a not-yet-aborted
        // signal, which no current test does — kept so this stays a real
        // generator (require-yield) rather than an always-throwing stub.
        yield { event: 'on_chat_model_stream', data: { chunk: { content: '' } } };
      }
      return gen();
    },
    graph: {
      getState: async () => ({
        tasks: [],
        config: { configurable: { checkpoint_id: 'cp-test' } },
      }),
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

// Captures the `input` argument passed to streamEvents so a test can assert
// on the kickoff message's exact content (fresh-start vs. continuation).
function fakeCapturingAgent(events: RawEvent[], capture: { input: unknown }) {
  return {
    streamEvents: (input: unknown): AsyncIterable<RawEvent> => {
      capture.input = input;
      async function* gen() {
        for (const e of events) yield e;
      }
      return gen();
    },
    graph: {
      getState: async () => ({
        tasks: [],
        config: { configurable: { checkpoint_id: 'cp-test' } },
      }),
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

// The metrics finalizeTurn stores on an assistant row's payload (#131).
interface MetricsPayload {
  durationMs?: number;
  usage?: { inputTokens: number; outputTokens: number };
  cost?: { tokensPerSecond?: number; dollars?: number };
}

interface StreamOptionsCapture {
  options?: { configurable?: Record<string, unknown> };
}

// Reports a real LLM call to the ObservabilityCallbackHandler executeTask
// attaches (options.callbacks[0]) before replaying `events` — the fakes
// above ignore callbacks, so without this every token total would be 0.
// The short pause makes the handler's measured LLM time non-zero, which is
// what tokens-per-second is computed from.
function fakeMeteredAgent(
  events: RawEvent[],
  usage: { inputTokens: number; outputTokens: number },
  capture: StreamOptionsCapture = {},
) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    streamEvents: (_input: unknown, options: any): AsyncIterable<RawEvent> => {
      capture.options = options;
      async function* gen() {
        const handler = options.callbacks[0];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await handler.handleLLMStart({} as any, [], 'llm-run-1');
        await new Promise((resolve) => setTimeout(resolve, 5));
        await handler.handleLLMEnd(
          {
            generations: [[{ text: 'done' }]],
            llmOutput: {
              usage_metadata: {
                input_tokens: usage.inputTokens,
                output_tokens: usage.outputTokens,
              },
            },
          },
          'llm-run-1',
        );
        await handler.handleChainEnd();
        for (const e of events) yield e;
      }
      return gen();
    },
    graph: {
      getState: async () => ({
        tasks: [],
        config: { configurable: { checkpoint_id: 'cp-test' } },
      }),
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

// Completion is decided by the complete_task tool itself (it can reject a
// "done" call — see complete-task.tool.ts), which reports acceptance through
// buildTaskAgent's onTaskComplete hook. The fake agents above only replay
// stream events, so this wraps each one: whenever it replays complete_task's
// on_tool_start, the *real* complete_task tool is invoked with those args,
// wired exactly the way buildTaskAgent wires it (getPlan from the store,
// onAccepted = the hook). That keeps the accept/nudge logic real rather than
// re-implemented here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeBuildTaskAgent(agent: any): typeof buildTaskAgent {
  return (async (
    task: Task,
    _provider?: string,
    _model?: string,
    _workspaceScope?: unknown,
    hooks?: TaskAgentHooks,
    run?: TaskRunBinding,
  ) => {
    const completeTask = makeCompleteTaskTool(task.id, {
      getPlan: () => getWorkspaceStore().getTask(task.id)?.plan ?? null,
      onAccepted: hooks?.onTaskComplete,
    });
    // Same real-tool wiring as complete_task above — hand_off_task's own
    // nudge-once rule (issue #364) is exercised for real rather than
    // re-implemented in this fake.
    const handOffTask = makeHandOffTaskTool(task.id, {
      hadHitlInterrupt: run?.hadHitlInterrupt,
      onAccepted: hooks?.onHandOff,
    });
    // Same real-tool wiring, for block_on_user_action — see
    // block-on-user-action.tool.ts and ADR-0059. No nudge-once rule to
    // exercise here; the real tool just has none.
    const blockOnUserAction = makeBlockOnUserActionTool(task.id, {
      onAccepted: hooks?.onBlockOnUserAction,
    });
    return {
      agent: {
        ...agent,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        streamEvents: (...args: any[]): AsyncIterable<RawEvent> => {
          const inner: AsyncIterable<RawEvent> = agent.streamEvents(...args);
          async function* gen() {
            for await (const e of inner) {
              if (e.event === 'on_tool_start' && e.name === 'complete_task') {
                await completeTask.invoke(e.data.input);
              }
              if (e.event === 'on_tool_start' && e.name === 'hand_off_task') {
                await handOffTask.invoke(e.data.input);
              }
              if (e.event === 'on_tool_start' && e.name === 'block_on_user_action') {
                await blockOnUserAction.invoke(e.data.input);
              }
              yield e;
            }
          }
          return gen();
        },
      },
      systemPrompt: 'test',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;
}

// Same wiring as fakeBuildTaskAgent above, but matching buildSubAgentAgent's
// own (task, roleConfig, workspaceScope?, hooks?) signature — used for an
// origin: 'agent' task, where executeTask() calls buildSubAgentAgent instead
// of buildTaskAgent.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeBuildSubAgentAgent(agent: any): typeof buildSubAgentAgent {
  return (async (
    task: Task,
    _roleConfig?: unknown,
    _workspaceScope?: unknown,
    hooks?: TaskAgentHooks,
  ) => {
    const completeTask = makeCompleteTaskTool(task.id, { onAccepted: hooks?.onTaskComplete });
    return {
      agent: {
        ...agent,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        streamEvents: (...args: any[]): AsyncIterable<RawEvent> => {
          const inner: AsyncIterable<RawEvent> = agent.streamEvents(...args);
          async function* gen() {
            for await (const e of inner) {
              if (e.event === 'on_tool_start' && e.name === 'complete_task') {
                await completeTask.invoke(e.data.input);
              }
              yield e;
            }
          }
          return gen();
        },
      },
      systemPrompt: 'test',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;
}

// Wraps a fake agent's streamEvents to record the config it was actually
// called with (its 2nd positional arg) before delegating — spying rather
// than re-implementing the assertion via a new mock, per this repo's
// orchestration-test convention. Used to prove task-execution.ts's
// recursionLimit is origin-aware (ADR-0062), not to re-test the recursion
// guard itself (that's recursion-guard.middleware.test.ts's job).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function spyStreamEventsConfig(agent: any): { agent: any; configs: unknown[] } {
  const configs: unknown[] = [];
  const original = agent.streamEvents.bind(agent);
  return {
    agent: {
      ...agent,
      streamEvents: (...args: unknown[]) => {
        configs.push(args[1]);
        return original(...args);
      },
    },
    configs,
  };
}

const COMPLETE_TASK_DONE_EVENTS: RawEvent[] = [
  {
    event: 'on_tool_start',
    name: 'complete_task',
    run_id: 'ct-1',
    data: { input: { outcome: 'done', summary: 'Wrote the page.' } },
  },
  { event: 'on_tool_end', name: 'complete_task', run_id: 'ct-1', data: { output: 'ok' } },
];

const HAND_OFF_TASK_EVENTS: RawEvent[] = [
  {
    event: 'on_tool_start',
    name: 'hand_off_task',
    run_id: 'ho-1',
    data: { input: { summary: 'Stopped at the user’s request before finishing.' } },
  },
  { event: 'on_tool_end', name: 'hand_off_task', run_id: 'ho-1', data: { output: 'ok' } },
];

const BLOCK_ON_USER_ACTION_EVENTS: RawEvent[] = [
  {
    event: 'on_tool_start',
    name: 'block_on_user_action',
    run_id: 'bo-1',
    data: {
      input: { note: 'Complete the OAuth consent flow and drop credentials.json in config/.' },
    },
  },
  { event: 'on_tool_end', name: 'block_on_user_action', run_id: 'bo-1', data: { output: 'ok' } },
];

const COMPLETE_TASK_FAILED_EVENTS: RawEvent[] = [
  {
    event: 'on_tool_start',
    name: 'complete_task',
    run_id: 'ct-2',
    data: { input: { outcome: 'failed', summary: 'Could not find the domain.' } },
  },
  { event: 'on_tool_end', name: 'complete_task', run_id: 'ct-2', data: { output: 'ok' } },
];

const TEST_PROVIDER = 'task-test-provider';
const TEST_MODEL = 'task-test-model';

describe('agents/task-execution', () => {
  let db: ReturnType<typeof openDatabase>;
  let store: WorkspaceStore;
  let threadStore: ThreadStore;
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'task-execution-test-'));
    db = openDatabase(join(dir, 'test.db'));
    store = new WorkspaceStore(db);
    bootWorkspaceStore(db);
    bootThreadStore(db);
    // Every run resolves its real provider/model and opens a trace before
    // the agent runs — nothing connects to this provider, since
    // buildTaskAgent is always faked.
    bootObservability(db);
    configManager.set('providers', [
      {
        name: TEST_PROVIDER,
        type: 'ollama',
        baseUrl: 'http://localhost:11434',
        defaultModel: TEST_MODEL,
      },
    ]);
    configManager.set('defaultProvider', TEST_PROVIDER);
    threadStore = getThreadStore();
  });

  afterEach(() => {
    configManager.set('providers', []);
    configManager.set('defaultProvider', '');
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function makeGlobalEntry(title = 'Global task'): QueueEntryWithTask {
    const task = store.createTask({ title, assignedTo: 'agent' });
    store.patchTask(task.id, { status: 'ready' });
    store.enqueueTask(task.id);
    return store.dequeueNext()! as QueueEntryWithTask;
  }

  function makeWorkspaceEntry(title = 'Workspace task'): {
    entry: QueueEntryWithTask;
    workspaceId: string;
  } {
    const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
    const task = store.createTask({ title, assignedTo: 'agent', workspaceId: workspace.id });
    store.patchTask(task.id, { status: 'ready' });
    store.enqueueTask(task.id);
    return { entry: store.dequeueNext()! as QueueEntryWithTask, workspaceId: workspace.id };
  }

  // Every run executes in its own thread, recorded on its queue row.
  function runThreadOf(entry: QueueEntryWithTask): string {
    return store.getQueueEntry(entry.id)!.threadId!;
  }

  it('marks the task done when complete_task is called with outcome "done"', async () => {
    const entry = makeGlobalEntry();
    await executeTask(entry, {
      buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
    });

    const task = store.getTask(entry.task.id)!;
    expect(task.status).to.equal('done');
    const queue = store.listQueue().find((q) => q.id === entry.id);
    expect(queue).to.equal(undefined); // 'done' entries fall out of the active-status filter
  });

  // Regression coverage for #363: a scheduler-triggered run has no live SSE
  // client (no `res`, unlike every other turn-runner in this app) — before
  // this fix, a wiki_updated event emitted mid-run via a direct
  // wiki_create_page/wiki_update_page tool call (getActiveSseWriter(threadId)
  // ?.(event), the same thing the real tools do) was silently dropped
  // entirely rather than just un-persisted, since this sink only ever
  // forwards to previousWriter (undefined here). This is the scenario
  // closest to the gmail-labeler retrospective that originally reported #363.
  it('persists a wiki_updated event emitted mid-run even with no live SSE client [orchestration]', async () => {
    function fakeAgentEmittingWikiUpdate(getThreadId: () => string, events: RawEvent[]) {
      return {
        streamEvents: (): AsyncIterable<RawEvent> => {
          async function* gen() {
            getActiveSseWriter(getThreadId())?.({
              type: 'wiki_updated',
              pageTitle: 'Router',
              pageKind: 'created',
              wikiName: 'self',
              path: 'entities/router.md',
            });
            for (const e of events) yield e;
          }
          return gen();
        },
        graph: {
          getState: async () => ({
            tasks: [],
            config: { configurable: { checkpoint_id: 'cp-test' } },
          }),
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any;
    }

    const entry = makeGlobalEntry();
    await executeTask(entry, {
      buildTaskAgent: fakeBuildTaskAgent(
        fakeAgentEmittingWikiUpdate(() => runThreadOf(entry), COMPLETE_TASK_DONE_EVENTS),
      ),
    });

    const task = store.getTask(entry.task.id)!;
    expect(task.status).to.equal('done');

    // No Wiki Domain is special-cased (#363) — deliberately uses "self".
    const persisted = threadStore
      .getThreadMessages(runThreadOf(entry))
      .find((m) => m.kind === 'wiki_update');
    expect(persisted, 'expected a persisted wiki_update row').to.not.equal(undefined);
    expect(persisted!.payload).to.deep.equal({
      pageTitle: 'Router',
      pageKind: 'created',
      wikiName: 'self',
      path: 'entities/router.md',
    });
  });

  it('marks the task failed when complete_task is called with outcome "failed"', async () => {
    const entry = makeGlobalEntry();
    await executeTask(entry, {
      buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_FAILED_EVENTS)),
    });

    const task = store.getTask(entry.task.id)!;
    expect(task.status).to.equal('failed');
  });

  describe('pinned provider/model (migration 41 — task model switching)', () => {
    const PINNED_PROVIDER = 'task-pinned-provider';
    const PINNED_MODEL = 'task-pinned-model';

    // Same wiring as fakeBuildTaskAgent above, but also records the
    // provider/model executeTask() actually resolved and passed in — the
    // behavior under test here, which the shared helper discards.
    function capturingBuildTaskAgent(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      agent: any,
      captured: { provider?: string; model?: string },
    ): typeof buildTaskAgent {
      return (async (
        task: Task,
        provider?: string,
        model?: string,
        _workspaceScope?: unknown,
        hooks?: TaskAgentHooks,
      ) => {
        captured.provider = provider;
        captured.model = model;
        const completeTask = makeCompleteTaskTool(task.id, {
          getPlan: () => getWorkspaceStore().getTask(task.id)?.plan ?? null,
          onAccepted: hooks?.onTaskComplete,
        });
        return {
          agent: {
            ...agent,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            streamEvents: (...args: any[]): AsyncIterable<RawEvent> => {
              const inner: AsyncIterable<RawEvent> = agent.streamEvents(...args);
              async function* gen() {
                for await (const e of inner) {
                  if (e.event === 'on_tool_start' && e.name === 'complete_task') {
                    await completeTask.invoke(e.data.input);
                  }
                  yield e;
                }
              }
              return gen();
            },
          },
          systemPrompt: 'test',
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
    }

    it("uses the task's pinned provider/model instead of the system default", async () => {
      configManager.set('providers', [
        {
          name: TEST_PROVIDER,
          type: 'ollama',
          baseUrl: 'http://localhost:11434',
          defaultModel: TEST_MODEL,
        },
        {
          name: PINNED_PROVIDER,
          type: 'ollama',
          baseUrl: 'http://localhost:11434',
          defaultModel: PINNED_MODEL,
        },
      ]);
      configManager.set('defaultProvider', TEST_PROVIDER);

      const task = store.createTask({ title: 'Pinned', assignedTo: 'agent' });
      store.patchTask(task.id, {
        status: 'ready',
        provider: PINNED_PROVIDER,
        model: PINNED_MODEL,
      });
      store.enqueueTask(task.id);
      const entry = store.dequeueNext()! as QueueEntryWithTask;

      const captured: { provider?: string; model?: string } = {};
      await executeTask(entry, {
        buildTaskAgent: capturingBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS), captured),
      });

      expect(captured.provider).to.equal(PINNED_PROVIDER);
      expect(captured.model).to.equal(PINNED_MODEL);
    });

    it('falls back to the system default when the pinned provider is no longer configured', async () => {
      const task = store.createTask({ title: 'Stale pin', assignedTo: 'agent' });
      store.patchTask(task.id, {
        status: 'ready',
        provider: 'ghost-provider-not-configured',
        model: 'ghost-model',
      });
      store.enqueueTask(task.id);
      const entry = store.dequeueNext()! as QueueEntryWithTask;

      const captured: { provider?: string; model?: string } = {};
      await executeTask(entry, {
        buildTaskAgent: capturingBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS), captured),
      });

      expect(captured.provider).to.equal(TEST_PROVIDER);
      expect(captured.model).to.equal(TEST_MODEL);
    });

    it('uses the system default when the task has no pin (legacy row)', async () => {
      const task = store.createTask({ title: 'Legacy', assignedTo: 'agent' });
      store.patchTask(task.id, { status: 'ready', provider: null, model: null });
      store.enqueueTask(task.id);
      const entry = store.dequeueNext()! as QueueEntryWithTask;

      const captured: { provider?: string; model?: string } = {};
      await executeTask(entry, {
        buildTaskAgent: capturingBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS), captured),
      });

      expect(captured.provider).to.equal(TEST_PROVIDER);
      expect(captured.model).to.equal(TEST_MODEL);
    });
  });

  describe('plan nudge (issue #203)', () => {
    const UNCHECKED_PLAN = [
      { step: 'Write the code', done: true },
      { step: 'Write the tests', done: false },
    ];

    function completeTaskCall(runId: string): RawEvent[] {
      return [
        {
          event: 'on_tool_start',
          name: 'complete_task',
          run_id: runId,
          data: { input: { outcome: 'done', summary: 'Shipped it.' } },
        },
        { event: 'on_tool_end', name: 'complete_task', run_id: runId, data: { output: 'ok' } },
      ];
    }

    it('fails a run whose only "done" call was nudged — the agent never confirmed completion [orchestration]', async () => {
      const entry = makeGlobalEntry();
      store.patchTask(entry.task.id, { plan: UNCHECKED_PLAN });

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(completeTaskCall('ct-a'))),
      });

      expect(store.getTask(entry.task.id)!.status).to.equal('failed');
    });

    it('completes a run once the agent repeats "done" after the nudge [orchestration]', async () => {
      const entry = makeGlobalEntry();
      store.patchTask(entry.task.id, { plan: UNCHECKED_PLAN });

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(
          fakeAgent([...completeTaskCall('ct-a'), ...completeTaskCall('ct-b')]),
        ),
      });

      expect(store.getTask(entry.task.id)!.status).to.equal('done');
    });

    it('completes on the first "done" when every plan step is already checked [orchestration]', async () => {
      const entry = makeGlobalEntry();
      store.patchTask(entry.task.id, {
        plan: UNCHECKED_PLAN.map((p) => ({ ...p, done: true })),
      });

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(completeTaskCall('ct-a'))),
      });

      expect(store.getTask(entry.task.id)!.status).to.equal('done');
    });
  });

  // Regression: workspace-chat's shared checkpoint thread means
  // agent.graph.getState() can report a pending interrupt left over from
  // extra tool-call activity in the *same* run that also called
  // complete_task (e.g. the model does one more shell_exec — a redundant
  // verification step — right after declaring the task done). finalizeTurn()
  // unconditionally dispatches any interrupt it finds in post-stream state,
  // before task-execution.ts ever gets to check completeTaskBox — so without
  // this fix, a real hitl_prompt row gets durably written and shown to the
  // user for a task that has already completed, with no parked queue row
  // ever backing it (parkQueueEntryForHitl is only called in the `else if
  // (interrupted)` branch, which completeTaskBox.current already won). That
  // orphaned, un-park-able prompt is exactly what later lets a stale /hitl
  // answer re-enqueue an already-finished task — see workspace-chat.route.ts's
  // own regression test for that half of the bug.
  it(
    'does not leave a dangling hitl_prompt when complete_task fires and the final ' +
      'graph state also reports a pending interrupt from the same run',
    async () => {
      const entry = makeGlobalEntry();
      const agent = fakeAgent(COMPLETE_TASK_DONE_EVENTS, {
        kind: 'shell_approval',
        command: 'ls -la',
        reason: 'redundant verification after completion',
      });

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      // The real completion must still win — this isn't in question.
      const task = store.getTask(entry.task.id)!;
      expect(task.status).to.equal('done');
      const queueEntry = store.listQueue().find((q) => q.id === entry.id);
      expect(queueEntry).to.equal(undefined); // 'done' entries fall out of the active-status filter

      // The bug: a hitl_prompt row for this same, already-completed task
      // must not be left sitting there for the user to click later.
      const messages = threadStore.getThreadMessages(runThreadOf(entry));
      const hitlRow = messages.find((m) => m.kind === 'hitl_prompt');
      expect(
        hitlRow,
        'expected no orphaned hitl_prompt row once complete_task has already won',
      ).to.equal(undefined);
    },
  );

  it('sets waiting_on_user (and reassigns to the user) on an ask_user-shaped interrupt', async () => {
    const entry = makeGlobalEntry();
    const agent = fakeAgent([], { kind: 'free_text', question: 'Which domain should I use?' });

    await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

    const task = store.getTask(entry.task.id)!;
    expect(task.status).to.equal('waiting_on_user');
    expect(task.assignedTo).to.equal('user');

    // The queue row is parked, not closed — it keeps its original queue
    // position (parkQueueEntryForHitl()) so a resume via the /hitl route
    // can't be queue-jumped by a sibling task that hasn't started yet.
    const queueEntry = store.listQueue().find((q) => q.id === entry.id);
    expect(queueEntry, 'expected the queue row to still exist, parked').to.not.equal(undefined);
    expect(queueEntry!.status).to.equal('paused');
    expect(queueEntry!.pauseReason).to.equal('chat');

    // The persisted hitl_prompt row carries taskId, so the /hitl route can
    // re-enqueue this exact task instead of resuming an interactive turn.
    const messages = threadStore.getThreadMessages(runThreadOf(entry));
    const hitlRow = messages.find((m) => m.kind === 'hitl_prompt');
    expect(hitlRow, 'expected a persisted hitl_prompt row').to.not.equal(undefined);
    expect((hitlRow!.payload as Record<string, unknown>).taskId).to.equal(task.id);
  });

  it('marks the task failed when the agent stops without calling complete_task or ask_user', async () => {
    const entry = makeGlobalEntry();
    const agent = fakeAgent([
      { event: 'on_chat_model_stream', data: { chunk: { content: 'Still thinking...' } } },
    ]);

    await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

    const task = store.getTask(entry.task.id)!;
    expect(task.status).to.equal('failed');
  });

  it('marks the task failed and never throws when the agent stream itself throws', async () => {
    const entry = makeGlobalEntry();
    const agent = fakeThrowingAgent([
      { event: 'on_chat_model_stream', data: { chunk: { content: 'partial' } } },
    ]);

    let threw = false;
    try {
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });
    } catch {
      threw = true;
    }
    expect(threw).to.equal(false);

    const task = store.getTask(entry.task.id)!;
    expect(task.status).to.equal('failed');
  });

  it('persists a classified errorCategory/error on the failed assistant row when the agent stream throws', async () => {
    const entry = makeGlobalEntry();
    const agent = fakeThrowingAgent([
      { event: 'on_chat_model_stream', data: { chunk: { content: 'partial' } } },
    ]);

    await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

    const messages = threadStore.getThreadMessages(runThreadOf(entry));
    const assistantRow = messages.find((m) => m.kind === 'assistant' && m.status === 'error');
    expect(assistantRow, 'expected a failed assistant row').to.not.equal(undefined);
    const payload = assistantRow!.payload as Record<string, unknown>;
    // The thrown error ("simulated stream failure") has no structured
    // status/type/code for classifyChatError to key off, so it resolves to
    // 'unknown' — this asserts the classification pipeline actually ran,
    // not any specific category.
    expect(payload.error).to.equal('simulated stream failure');
    expect(payload.errorCategory).to.equal('unknown');
  });

  describe('usage metrics and trace (issue #132)', () => {
    const USAGE = { inputTokens: 1000, outputTokens: 500 };

    // finalizeTurn persists metrics on the turn's final assistant segment —
    // the last assistant row in the run thread.
    function finalAssistantRow(entry: QueueEntryWithTask) {
      const rows = threadStore
        .getThreadMessages(runThreadOf(entry))
        .filter((m) => m.kind === 'assistant');
      expect(rows.length, 'the run should have written an assistant row').to.be.greaterThan(0);
      return rows[rows.length - 1]!;
    }

    function runTrace(entry: QueueEntryWithTask) {
      const traces = getObservabilityStore().find({ threadId: runThreadOf(entry) });
      expect(traces, 'each run turn should open exactly one trace').to.have.length(1);
      return traces[0]!;
    }

    it('persists duration, token counts and tokens-per-second on the run message [orchestration]', async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeMeteredAgent(COMPLETE_TASK_DONE_EVENTS, USAGE)),
      });

      // These survive a reload only because they're on the stored row,
      // not just the live usage_stats event nobody is listening to.
      const payload = finalAssistantRow(entry).payload as MetricsPayload;
      expect(payload.durationMs, 'duration should be persisted').to.be.a('number');
      expect(payload.usage).to.deep.equal(USAGE);
      expect(payload.cost?.tokensPerSecond, 'tok/s should be persisted').to.be.a('number');
    });

    it('prices the run message when a rate exists for the resolved provider/model [orchestration]', async () => {
      configManager.set('providers', [
        {
          name: TEST_PROVIDER,
          type: 'ollama',
          baseUrl: 'http://localhost:11434',
          defaultModel: TEST_MODEL,
          models: [{ id: TEST_MODEL, inputPricePerM: 10, outputPricePerM: 20 }],
        },
      ]);
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeMeteredAgent(COMPLETE_TASK_DONE_EVENTS, USAGE)),
      });

      // 1000 in * $10/1M + 500 out * $20/1M — only reachable if the
      // run's model is resolved rather than left undefined.
      const payload = finalAssistantRow(entry).payload as MetricsPayload;
      expect(payload.cost?.dollars).to.be.closeTo(0.02, 1e-9);
    });

    it('still shows duration, tok/s and tokens with no dollar figure when no rate is configured [orchestration]', async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeMeteredAgent(COMPLETE_TASK_DONE_EVENTS, USAGE)),
      });

      const payload = finalAssistantRow(entry).payload as MetricsPayload;
      expect(payload.cost, 'no rate means no dollar figure').to.not.have.property('dollars');
      expect(payload.durationMs).to.be.a('number');
      expect(payload.usage).to.deep.equal(USAGE);
      expect(payload.cost?.tokensPerSecond).to.be.a('number');
    });

    it('records which provider and model produced the run message [orchestration]', async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeMeteredAgent(COMPLETE_TASK_DONE_EVENTS, USAGE)),
      });

      const row = finalAssistantRow(entry);
      expect(row.provider).to.equal(TEST_PROVIDER);
      expect(row.model).to.equal(TEST_MODEL);
    });

    it('builds the agent on the resolved provider/model, so what runs is what gets priced [orchestration]', async () => {
      const entry = makeGlobalEntry();
      const inner = fakeBuildTaskAgent(fakeMeteredAgent(COMPLETE_TASK_DONE_EVENTS, USAGE));
      const calls: Array<[string | undefined, string | undefined]> = [];
      const recording = ((...args: Parameters<typeof buildTaskAgent>) => {
        calls.push([args[1], args[2]]);
        return inner(...args);
      }) as typeof buildTaskAgent;

      await executeTask(entry, { buildTaskAgent: recording });

      expect(calls).to.deep.equal([[TEST_PROVIDER, TEST_MODEL]]);
    });

    it('records a closed task-run trace for the run, linked to its task [orchestration]', async () => {
      const entry = makeGlobalEntry();
      const capture: StreamOptionsCapture = {};
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(
          fakeMeteredAgent(COMPLETE_TASK_DONE_EVENTS, USAGE, capture),
        ),
      });

      const trace = runTrace(entry);
      expect(trace).to.include({
        source: 'task-run',
        taskId: entry.task.id,
        provider: TEST_PROVIDER,
        model: TEST_MODEL,
        totalTokens: 1500,
        error: null,
      });
      expect(trace.endedAt, 'the trace must be closed when the run ends').to.be.a('string');
      expect(trace.llmCallCount, 'the run LLM call should be recorded as a span').to.equal(1);
      // model-input-snapshot.middleware.ts records per-turn tool availability
      // against this id (#207) — without it task runs get no tool snapshot.
      expect(capture.options?.configurable?.trace_id).to.equal(trace.traceId);
    });

    it('records the classified failure on the trace when the stream fails [orchestration]', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeThrowingAgent([
        { event: 'on_chat_model_stream', data: { chunk: { content: 'partial' } } },
      ]);

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const summary = store.getTaskRun(entry.id)!.summary!;
      const trace = runTrace(entry);
      expect(trace.error, 'a failed run must not look like a clean trace').to.be.a('string');
      // The run summary is "Run failed: <classified message>".
      expect(summary).to.equal(`Run failed: ${trace.error}`);
      expect(trace.endedAt).to.be.a('string');
    });

    it('records a cancelled run as stopped on its trace [orchestration]', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeAbortingAgent(entry.id, 'cancel');

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect(runTrace(entry).error).to.equal('Stopped.');
    });

    it('still finishes the run and frees its thread when closing the trace fails [orchestration]', async () => {
      // executeTask must never throw or leave its thread claimed — a broken
      // trace write would otherwise wedge every later turn in that thread.
      const obsStore = getObservabilityStore();
      obsStore.endTrace = () => {
        throw new Error('database is locked');
      };
      const entry = makeGlobalEntry();

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeMeteredAgent(COMPLETE_TASK_DONE_EVENTS, USAGE)),
      });

      expect(store.getTask(entry.task.id)!.status).to.equal('done');
      expect(getActiveSseWriter(runThreadOf(entry)), 'the run thread must be released').to.equal(
        undefined,
      );
    });

    it('records running out of steps on its trace [orchestration]', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeThrowingAgent(
        [{ event: 'on_chat_model_stream', data: { chunk: { content: 'partial' } } }],
        Object.assign(new Error('Recursion limit reached'), { name: 'GraphRecursionError' }),
      );

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect(runTrace(entry).error).to.equal('Ran out of steps before completing this task.');
    });
  });

  describe('error classification against the default provider', () => {
    const NAMED_OPENAI_PROVIDER = 'glm-classification-test-provider';

    beforeEach(() => {
      // A user-named OpenAI-compatible provider — the name deliberately isn't
      // 'openai', so classification must key off `type`, not `name`.
      configManager.set('providers', [
        {
          name: NAMED_OPENAI_PROVIDER,
          type: 'openai',
          apiKey: 'test-key',
          defaultModel: 'test-model',
        },
      ]);
      configManager.set('defaultProvider', NAMED_OPENAI_PROVIDER);
    });

    afterEach(() => {
      configManager.set('providers', []);
      configManager.set('defaultProvider', '');
    });

    it('classifies a 403 from a custom-named OpenAI-type default provider as auth [orchestration]', async () => {
      // Regression: task runs used to pass env.defaultProvider (a provider
      // *name*) to classifyChatError, which only recognizes provider
      // *types* — so the category always fell through to 'unknown'.
      const entry = makeGlobalEntry();
      const agent = fakeThrowingAgent(
        [{ event: 'on_chat_model_stream', data: { chunk: { content: 'partial' } } }],
        Object.assign(new Error('403 Forbidden'), { status: 403 }),
      );

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const assistantRow = threadStore
        .getThreadMessages(runThreadOf(entry))
        .find((m) => m.kind === 'assistant' && m.status === 'error');
      expect(assistantRow, 'expected a failed assistant row').to.not.equal(undefined);
      const payload = assistantRow!.payload as Record<string, unknown>;
      expect(
        payload.errorCategory,
        'a 403 from an openai-type provider must be classified as auth',
      ).to.equal('auth');
    });
  });

  describe('one thread per run (cron task triggers design §3)', () => {
    it('mints a dedicated "task" thread for a new run and records it on the run [orchestration]', async () => {
      const entry = makeGlobalEntry('Nightly summary');
      expect(entry.threadId).to.equal(null);

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const threadId = runThreadOf(entry);
      const summary = threadStore.listThreads({ type: 'task' }).find((t) => t.id === threadId);
      expect(summary, 'expected a type:"task" thread row').to.not.equal(undefined);
      expect(summary!.title).to.equal('Nightly summary — run #1');
    });

    it('gives each run of the same task its own thread, so history never accumulates [orchestration]', async () => {
      const first = makeGlobalEntry();
      await executeTask(first, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });
      store.patchTask(first.task.id, { status: 'ready' });
      store.enqueueTask(first.task.id);
      const second = store.dequeueNext()! as QueueEntryWithTask;
      await executeTask(second, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(runThreadOf(second)).to.not.equal(runThreadOf(first));
    });

    it('runs a workspace task in its own thread, not the workspace chat thread [orchestration]', async () => {
      const { entry, workspaceId } = makeWorkspaceEntry();

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const workspaceThread = store.getWorkspace(workspaceId)!.threadId;
      expect(
        workspaceThread,
        'the workspace chat thread is still minted, for markers',
      ).to.not.equal(null);
      expect(runThreadOf(entry)).to.not.equal(workspaceThread);
      const assistantInChat = threadStore
        .getThreadMessages(workspaceThread!)
        .filter((m) => m.kind === 'assistant');
      expect(
        assistantInChat,
        'the run transcript must not land in the workspace chat',
      ).to.have.length(0);
    });

    it('reuses the run thread when continuing a run that already started (HITL answer / resume) [orchestration]', async () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      store.patchTask(task.id, { status: 'ready' });
      const queued = store.enqueueTask(task.id);
      store.setQueueEntryThread(queued.id, 'existing-run-thread');
      const entry = store.dequeueNext()! as QueueEntryWithTask;

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(runThreadOf(entry)).to.equal('existing-run-thread');
    });

    it('copies start/end markers into the workspace chat, linking back to the run [orchestration]', async () => {
      const { entry, workspaceId } = makeWorkspaceEntry();

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const markers = threadStore
        .getThreadMessages(store.getWorkspace(workspaceId)!.threadId!)
        .filter((m) => m.kind === 'task_run_marker')
        .map((m) => m.payload as Record<string, unknown>);
      expect(markers.map((m) => m.phase)).to.deep.equal(['start', 'end']);
      expect(markers[1]).to.include({
        runThreadId: runThreadOf(entry),
        runNumber: 1,
        triggerSource: 'manual',
        outcome: 'done',
      });
    });
  });

  it("copies a workspace run's question into the workspace chat so it can be answered there [orchestration]", async () => {
    const { entry, workspaceId } = makeWorkspaceEntry();
    const agent = fakeAgent([], { kind: 'free_text', question: 'Which branch?' });

    await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

    const chatThread = store.getWorkspace(workspaceId)!.threadId!;
    const copy = threadStore.getThreadMessages(chatThread).find((m) => m.kind === 'hitl_prompt');
    expect(copy, 'expected the question in the workspace chat').to.not.equal(undefined);
    expect(copy!.payload).to.include({
      question: 'Which branch?',
      taskId: entry.task.id,
      runThreadId: runThreadOf(entry),
    });
  });

  describe('run summaries and clean slate', () => {
    it("persists complete_task's summary on the run [orchestration]", async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });
      expect(store.getQueueEntry(entry.id)!.summary).to.equal('Wrote the page.');
    });

    it('falls back to a canned summary for a stall with no usable text (issue #364) [orchestration]', async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent([])),
      });
      expect(store.getQueueEntry(entry.id)!.summary).to.match(/^Stopped without completing/);
    });

    it(
      'preserves the agent’s own last message as the summary for a stall, instead of the canned ' +
        'fallback (issue #364) [orchestration]',
      async () => {
        const entry = makeGlobalEntry();
        await executeTask(entry, {
          buildTaskAgent: fakeBuildTaskAgent(
            fakeAgent([
              {
                event: 'on_chat_model_stream',
                data: { chunk: { content: 'Looked promising but I ran out of ideas here.' } },
              },
            ]),
          ),
        });
        expect(store.getQueueEntry(entry.id)!.summary).to.equal(
          'Looked promising but I ran out of ideas here.',
        );
      },
    );

    it('writes a classified failure summary when the stream throws [orchestration]', async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([])) });
      const queueSummary = store.getQueueEntry(entry.id)!.summary;
      expect(queueSummary).to.match(/^Run failed: /);

      // The same summary carries through to the end marker, so workspace
      // chat (and a future run's kickoff) can see why the run failed
      // without a separate lookup.
      const end = threadStore
        .getThreadMessages(runThreadOf(entry))
        .find(
          (m) =>
            m.kind === 'task_run_marker' && (m.payload as Record<string, unknown>).phase === 'end',
        );
      expect((end!.payload as Record<string, unknown>).summary).to.equal(queueSummary);
    });

    it(
      'falls back to the canned summary when GraphRecursionError leaves no partial text ' +
        '(issue #364) [orchestration]',
      async () => {
        const entry = makeGlobalEntry();
        const agent = fakeThrowingAgent(
          [],
          Object.assign(new Error('Recursion limit reached'), { name: 'GraphRecursionError' }),
        );

        await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

        expect(store.getQueueEntry(entry.id)!.summary).to.equal(
          'Ran out of steps before completing this task.',
        );
      },
    );

    it(
      'preserves partial text as the summary when GraphRecursionError fires mid-stream ' +
        '(issue #364) [orchestration]',
      async () => {
        const entry = makeGlobalEntry();
        // Long enough that flushDelta's SAFE_MARGIN (it withholds a short
        // tail in case it's a split <think> tag boundary — see
        // stream-handler.ts) still flushes a real, identifiable prefix into
        // parse.content before the thrown error wraps it as a
        // PipeEventsError. The trailing few characters are never flushed on
        // this path (drainBuffer only runs on a clean return, not a throw),
        // so this asserts on a prefix, not full-string equality.
        const partialText =
          'Looked promising but I ran out of ideas before finishing the migration.';
        const agent = fakeThrowingAgent(
          [{ event: 'on_chat_model_stream', data: { chunk: { content: partialText } } }],
          Object.assign(new Error('Recursion limit reached'), { name: 'GraphRecursionError' }),
        );

        await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

        // traceError itself stays the fixed diagnostic string regardless of
        // this fix — see "records running out of steps on its trace" in the
        // "usage metrics and trace" describe block, which already covers it.
        const summary = store.getQueueEntry(entry.id)!.summary;
        expect(summary, 'expected the real partial text, not the canned fallback').to.not.equal(
          'Ran out of steps before completing this task.',
        );
        expect(summary).to.include('Looked promising but I ran out of ideas');
      },
    );

    it(
      'settles a run to handed_off (not failed) when hand_off_task is accepted after a HITL ' +
        'interrupt (issue #364) [orchestration]',
      async () => {
        const entry = makeGlobalEntry();
        // First run: an ask_user-shaped interrupt parks the queue row with
        // pauseReason 'chat' — the signal hand_off_task's nudge-once rule
        // reads (see hand-off-task.tool.ts).
        await executeTask(entry, {
          buildTaskAgent: fakeBuildTaskAgent(
            fakeAgent([], { kind: 'free_text', question: 'Which region should I use?' }),
          ),
        });
        expect(store.getTask(entry.task.id)!.status).to.equal('waiting_on_user');

        // Resume: mirrors answerTaskPrompt's own patch (tasks.handlers.ts) —
        // dequeueNext() treats a task still sitting at 'waiting_on_user' as
        // occupying its scope, so it must move off that status before the
        // queue row can be picked back up.
        store.patchTask(entry.task.id, { status: 'ready', assignedTo: 'agent' });
        // The user answers by asking the run to stop, and the agent calls
        // hand_off_task instead of complete_task or trailing off.
        store.resumePausedEntry(entry.id);
        const resumed = store.dequeueNext()! as QueueEntryWithTask;
        await executeTask(resumed, {
          buildTaskAgent: fakeBuildTaskAgent(fakeAgent(HAND_OFF_TASK_EVENTS)),
        });

        expect(store.getQueueEntry(entry.id)!.status).to.equal('handed_off');
        expect(store.getQueueEntry(entry.id)!.summary).to.equal(
          'Stopped at the user’s request before finishing.',
        );
        expect(store.getTask(entry.task.id)!.status, 'settles to blocked, not handed_off').to.equal(
          'blocked',
        );
      },
    );

    it('unchecks every plan step for a new run but keeps the steps and the goal [orchestration]', async () => {
      const task = store.createTask({
        title: 't',
        assignedTo: 'agent',
        outcome: 'Report sent',
        plan: [
          { step: 'Gather data', done: true },
          { step: 'Send report', done: true },
        ],
      });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      const entry = store.dequeueNext()! as QueueEntryWithTask;
      let planSeenByAgent: unknown = null;

      await executeTask(entry, {
        buildTaskAgent: (async (t: Task, ...rest: unknown[]) => {
          planSeenByAgent = t.plan;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return (fakeBuildTaskAgent(fakeAgent([])) as any)(t, ...rest);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        }) as any,
      });

      expect(planSeenByAgent).to.deep.equal([
        { step: 'Gather data', done: false },
        { step: 'Send report', done: false },
      ]);
      expect(store.getTask(task.id)!.outcome, "the goal is the user's, never cleared").to.equal(
        'Report sent',
      );
    });
  });

  describe('previous-run history in the kickoff', () => {
    function rerun(taskId: string): QueueEntryWithTask {
      store.patchTask(taskId, { status: 'ready' });
      store.enqueueTask(taskId);
      return store.dequeueNext()! as QueueEntryWithTask;
    }

    it("lists the previous run's summary and binds read_task_run on the next run [orchestration]", async () => {
      const first = makeGlobalEntry('Audit');
      await executeTask(first, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const second = rerun(first.task.id);
      const capture: { input: unknown } = { input: null };
      let binding: unknown = null;
      await executeTask(second, {
        buildTaskAgent: (async (...args: unknown[]) => {
          binding = args[5];
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return (fakeBuildTaskAgent(fakeCapturingAgent([], capture)) as any)(...args);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        }) as any,
      });

      const content = (capture.input as { messages: { content: string }[] }).messages[0]!.content;
      expect(content).to.include('This is run #2 (started manually).');
      expect(content).to.include('"Wrote the page."');
      expect(content).to.include(`read_task_run({"runId":"${first.id}"})`);
      expect(binding).to.deep.equal({
        runId: second.id,
        hasPreviousRun: true,
        hadHitlInterrupt: false,
      });
    });

    it('does not bind read_task_run on a first run, which has nothing to read [orchestration]', async () => {
      const entry = makeGlobalEntry();
      let binding: unknown = null;
      await executeTask(entry, {
        buildTaskAgent: (async (...args: unknown[]) => {
          binding = args[5];
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return (fakeBuildTaskAgent(fakeAgent([])) as any)(...args);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        }) as any,
      });
      expect(binding).to.deep.equal({
        runId: entry.id,
        hasPreviousRun: false,
        hadHitlInterrupt: false,
      });
    });
  });

  it('writes start and end task_run_marker rows bracketing the run', async () => {
    const entry = makeGlobalEntry();
    await executeTask(entry, {
      buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
    });

    const markers = threadStore
      .getThreadMessages(runThreadOf(entry))
      .filter((m) => m.kind === 'task_run_marker');
    expect(markers).to.have.length(2);
    const start = markers.find((m) => (m.payload as Record<string, unknown>).phase === 'start');
    const end = markers.find((m) => (m.payload as Record<string, unknown>).phase === 'end');
    expect(start, 'expected a start marker').to.not.equal(undefined);
    expect(end, 'expected an end marker').to.not.equal(undefined);
    expect((end!.payload as Record<string, unknown>).outcome).to.equal('done');
  });

  it('carries the task description through to the task_run_marker payload', async () => {
    const task = store.createTask({
      title: 'Global task',
      description: 'The full instruction this run is working from.',
      assignedTo: 'agent',
    });
    store.patchTask(task.id, { status: 'ready' });
    store.enqueueTask(task.id);
    const entry = store.dequeueNext()! as QueueEntryWithTask;

    await executeTask(entry, {
      buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
    });

    const start = threadStore
      .getThreadMessages(runThreadOf(entry))
      .find(
        (m) =>
          m.kind === 'task_run_marker' && (m.payload as Record<string, unknown>).phase === 'start',
      );
    expect((start!.payload as Record<string, unknown>).taskDescription).to.equal(
      'The full instruction this run is working from.',
    );
  });

  it('clears the active SSE writer slot after the run, including after a thrown error', async () => {
    const entry = makeGlobalEntry();
    const agent = fakeThrowingAgent([]);

    await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

    expect(getActiveSseWriter(runThreadOf(entry))).to.equal(undefined);
  });

  describe('abort handling (cancel / pause / take-over)', () => {
    it('marks the task cancelled when the abort registry shows a "cancel" intent', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeAbortingAgent(entry.id, 'cancel', [
        { event: 'on_chat_model_stream', data: { chunk: { content: 'partial' } } },
      ]);

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(task.status).to.equal('cancelled');
      // 'cancelled' entries fall out of listQueue()'s active-status filter.
      expect(store.listQueue().find((q) => q.id === entry.id)).to.equal(undefined);
    });

    it('parks the task at "blocked" when the abort registry shows a "pause" intent', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeAbortingAgent(entry.id, 'pause');

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(task.status).to.equal('blocked');
      const queue = store.listQueue().find((q) => q.id === entry.id)!;
      expect(queue.status).to.equal('paused');
      expect(queue.pauseReason).to.equal('user');
      expect(queue.pausedAt).to.not.equal(null);

      // A user-initiated pause sets no summary — the end marker must omit
      // the field entirely rather than carry a null/empty one.
      const end = threadStore
        .getThreadMessages(runThreadOf(entry))
        .find(
          (m) =>
            m.kind === 'task_run_marker' && (m.payload as Record<string, unknown>).phase === 'end',
        );
      expect(end!.payload).to.not.have.property('summary');
    });

    it('retires the queue row without touching status/assignedTo on a "take-over" intent', async () => {
      const entry = makeGlobalEntry();
      // Simulates the take-over route handler's synchronous pre-write,
      // committed before the abort is even triggered.
      store.patchTask(entry.task.id, { status: 'pending', assignedTo: 'user' });
      const agent = fakeAbortingAgent(entry.id, 'take-over');

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(task.status).to.equal('pending');
      expect(task.assignedTo).to.equal('user');
      expect(store.listQueue().find((q) => q.id === entry.id)).to.equal(undefined);
    });

    it('still marks the task failed when the stream throws with no abort intent recorded (regression)', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeThrowingAgent([]);

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(task.status).to.equal('failed');
    });

    it('sends a continuation-flavored kickoff message when resuming a paused entry', async () => {
      const fresh = makeGlobalEntry('Resume me');
      store.parkQueueEntry(fresh.id);
      store.resumePausedEntry(fresh.id);
      const resumed = store.dequeueNext()! as QueueEntryWithTask;
      expect(resumed.pausedAt, 'expected pausedAt to survive the resume').to.not.equal(null);

      const capture: { input: unknown } = { input: undefined };
      await executeTask(resumed, {
        buildTaskAgent: fakeBuildTaskAgent(fakeCapturingAgent(COMPLETE_TASK_DONE_EVENTS, capture)),
      });

      const input = capture.input as { messages: { role: string; content: string }[] };
      expect(input.messages[0].content).to.include('continue from where you left off');
    });

    it('sends the fresh-start kickoff message for a task that was never paused (regression)', async () => {
      const entry = makeGlobalEntry('Fresh task');
      const capture: { input: unknown } = { input: undefined };

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeCapturingAgent(COMPLETE_TASK_DONE_EVENTS, capture)),
      });

      const input = capture.input as { messages: { role: string; content: string }[] };
      expect(input.messages[0].content).to.include('Begin work on this task now');
    });
  });

  describe("sub-agent completion notification (origin='agent' — issue #161)", () => {
    // No provider is configured in this test environment, so
    // deliverSubAgentCompletion()'s attempt to actually build the parent's
    // agent and run a notification turn fails harmlessly inside its own
    // try/catch (never throws — see sub-agent-notification.ts) — these
    // tests assert on the synchronous, provider-independent part of that
    // flow: the sub_agent_marker written into the parent thread before the
    // agent build is even attempted.
    //
    // executeTask() resolves an origin='agent' task's agent via
    // buildSubAgentAgent, not buildTaskAgent — so every test below injects
    // buildSubAgentAgent (via fakeBuildSubAgentAgent) instead, and this
    // block's own beforeEach configures the 'researcher' role every
    // makeSubAgentEntry() call defaults to, so role resolution succeeds.
    beforeEach(() => {
      configManager.set('agent', { roles: { researcher: {} } });
    });

    afterEach(() => {
      configManager.set('agent', { roles: {} });
    });

    function makeSubAgentEntry(
      opts: {
        role?: string;
        goal?: string;
        parentThreadId?: string;
        dispatchGroupId?: string;
      } = {},
    ): QueueEntryWithTask {
      const parentThreadId = opts.parentThreadId ?? 'parent-thread-1';
      threadStore.upsertThreadOnFirstMessage(parentThreadId, 'Parent', 'chat');
      store.createSubAgentTask({
        role: opts.role ?? 'researcher',
        goal: opts.goal ?? 'Find something',
        parentThreadId,
        dispatchGroupId: opts.dispatchGroupId ?? 'group-1',
      });
      return store.dequeueNext()! as QueueEntryWithTask;
    }

    function completionMarkers(parentThreadId: string) {
      return threadStore
        .getThreadMessages(parentThreadId)
        .filter(
          (m) =>
            m.kind === 'sub_agent_marker' &&
            (m.payload as Record<string, unknown>).phase === 'completion',
        );
    }

    it('writes a completion sub_agent_marker into the parent thread when complete_task fires', async () => {
      const entry = makeSubAgentEntry({ parentThreadId: 'parent-a', dispatchGroupId: 'group-a' });

      await executeTask(entry, {
        buildSubAgentAgent: fakeBuildSubAgentAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(store.getTask(entry.task.id)!.status).to.equal('done');
      const markers = completionMarkers('parent-a');
      expect(markers).to.have.length(1);
      const payload = markers[0]!.payload as Record<string, unknown>;
      expect(payload.taskId).to.equal(entry.task.id);
      expect(payload.role).to.equal('researcher');
      expect(payload.outcome).to.equal('done');
      expect(payload.remainingCount).to.equal(0);
      // The Run's own thread, minted by this same executeTask() call, must
      // be the one the completion marker links to.
      expect(payload.runThreadId).to.equal(store.getQueueEntry(entry.id)!.threadId);
    });

    it('computes remainingCount against a still-pending sibling sharing dispatchGroupId', async () => {
      const first = makeSubAgentEntry({ parentThreadId: 'parent-b', dispatchGroupId: 'group-b' });
      // A sibling created after — sharing the same dispatchGroupId/parent —
      // stays queued (never dequeued), simulating it still being in flight.
      store.createSubAgentTask({
        role: 'researcher',
        goal: 'sibling goal',
        parentThreadId: 'parent-b',
        dispatchGroupId: 'group-b',
      });

      await executeTask(first, {
        buildSubAgentAgent: fakeBuildSubAgentAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const markers = completionMarkers('parent-b');
      expect(markers).to.have.length(1);
      expect((markers[0]!.payload as Record<string, unknown>).remainingCount).to.equal(1);
    });

    it('delivers a failed-outcome notification when the agent stops without calling complete_task', async () => {
      const entry = makeSubAgentEntry({ parentThreadId: 'parent-c', dispatchGroupId: 'group-c' });
      const agent = fakeAgent([
        { event: 'on_chat_model_stream', data: { chunk: { content: 'Still thinking...' } } },
      ]);

      await executeTask(entry, { buildSubAgentAgent: fakeBuildSubAgentAgent(agent) });

      expect(store.getTask(entry.task.id)!.status).to.equal('failed');
      const markers = completionMarkers('parent-c');
      expect(markers).to.have.length(1);
      expect((markers[0]!.payload as Record<string, unknown>).outcome).to.equal('failed');
    });

    it('delivers a cancelled-outcome notification when the abort registry shows a "cancel" intent', async () => {
      const entry = makeSubAgentEntry({ parentThreadId: 'parent-d', dispatchGroupId: 'group-d' });
      const agent = fakeAbortingAgent(entry.id, 'cancel', [
        { event: 'on_chat_model_stream', data: { chunk: { content: 'partial' } } },
      ]);

      await executeTask(entry, { buildSubAgentAgent: fakeBuildSubAgentAgent(agent) });

      expect(store.getTask(entry.task.id)!.status).to.equal('cancelled');
      const markers = completionMarkers('parent-d');
      expect(markers).to.have.length(1);
      const payload = markers[0]!.payload as Record<string, unknown>;
      expect(payload.outcome).to.equal('cancelled');
      // cancelled is delivered with no summary (deliverSubAgentCompletion's
      // 3rd arg omitted) — confirms runThreadId still threads through as
      // the 4th arg regardless.
      expect(payload.runThreadId).to.equal(store.getQueueEntry(entry.id)!.threadId);
    });

    it("does not write a sub_agent_marker for an ordinary origin='user' task", async () => {
      const entry = makeGlobalEntry('Ordinary task');
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const markers = threadStore
        .getThreadMessages(runThreadOf(entry))
        .filter((m) => m.kind === 'sub_agent_marker');
      expect(markers).to.have.length(0);
    });

    it("delivers a failed-outcome notification with the loop guard's summary when the agent throws StagnationLimitError", async () => {
      const entry = makeSubAgentEntry({ parentThreadId: 'parent-e', dispatchGroupId: 'group-e' });
      const stagnationError = Object.assign(new Error('Stagnation limit reached'), {
        name: 'StagnationLimitError',
        summary: 'Repeated the same shell_exec check 5 times with no new information.',
        reason: 'stagnation',
      });
      const agent = fakeThrowingAgent([], stagnationError);

      await executeTask(entry, { buildSubAgentAgent: fakeBuildSubAgentAgent(agent) });

      expect(store.getTask(entry.task.id)!.status).to.equal('failed');
      // A Loop-Guard Exhaustion, not a Stalled Run's "no detected reason" —
      // see GLOSSARY.md § Task Runs, ADR-0062.
      expect(store.getQueueEntry(entry.id)!.failureReason).to.equal('loop_guard_exhausted');
      // Same provider-independent scope as the adjacent tests in this
      // describe block (see its header comment): the marker payload itself
      // carries outcome/remainingCount, not summary — summary flows into
      // buildNotificationMessage()'s headless-turn text, which this test
      // environment's missing provider config prevents from completing.
      const markers = completionMarkers('parent-e');
      expect(markers).to.have.length(1);
      expect((markers[0]!.payload as Record<string, unknown>).outcome).to.equal('failed');
    });

    it('delivers a failed-outcome notification with its own message, not a generic "Run failed:"-prefixed one, when the agent throws ContextBudgetExceededError', async () => {
      const entry = makeSubAgentEntry({ parentThreadId: 'parent-f', dispatchGroupId: 'group-f' });
      const contextBudgetError = Object.assign(
        new Error(
          'Turn Overflow: even fully truncated tool output does not fit the configured context budget.',
        ),
        { name: 'ContextBudgetExceededError' },
      );
      const agent = fakeThrowingAgent([], contextBudgetError);

      await executeTask(entry, { buildSubAgentAgent: fakeBuildSubAgentAgent(agent) });

      expect(store.getTask(entry.task.id)!.status).to.equal('failed');
      const markers = completionMarkers('parent-f');
      expect(markers).to.have.length(1);
      expect((markers[0]!.payload as Record<string, unknown>).outcome).to.equal('failed');
      // This is the actual regression this test guards: falling through to
      // the generic catch-all would run classifyChatError and prefix the
      // summary with "Run failed: ", losing the error's own message.
      expect(store.getQueueEntry(entry.id)!.summary).to.equal(contextBudgetError.message);
    });

    it('fails cleanly, with neither builder invoked, when the dispatched role no longer exists', async () => {
      // Dispatched, then the role was deleted before this run started —
      // spawn_sub_agent already validates/falls back at dispatch time, so
      // this can only happen from a role deletion racing an already-queued
      // run, not a bad role name reaching executeTask() directly.
      configManager.set('agent', { roles: {} });
      const entry = makeSubAgentEntry({ parentThreadId: 'parent-g', dispatchGroupId: 'group-g' });

      let taskBuilderCalled = false;
      let subAgentBuilderCalled = false;
      await executeTask(entry, {
        buildTaskAgent: ((...args: unknown[]) => {
          taskBuilderCalled = true;
          return fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS))(
            ...(args as Parameters<typeof buildTaskAgent>),
          );
        }) as typeof buildTaskAgent,
        buildSubAgentAgent: ((...args: unknown[]) => {
          subAgentBuilderCalled = true;
          return fakeBuildSubAgentAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS))(
            ...(args as Parameters<typeof buildSubAgentAgent>),
          );
        }) as typeof buildSubAgentAgent,
      });

      expect(taskBuilderCalled).to.equal(false);
      expect(subAgentBuilderCalled).to.equal(false);
      expect(store.getTask(entry.task.id)!.status).to.equal('failed');
      expect(store.getQueueEntry(entry.id)!.summary).to.include('no longer exists');
      const markers = completionMarkers('parent-g');
      expect(markers).to.have.length(1);
      expect((markers[0]!.payload as Record<string, unknown>).outcome).to.equal('failed');
    });

    it("sizes streamEvents' Backstop from subAgentRecursionLimit, not the shared env.agent.recursionLimit (ADR-0062, ADR-0080)", async () => {
      const agentConfig = {
        roles: { researcher: {} },
        subAgentRecursionLimit: 7,
        recursionLimit: 999,
      };
      configManager.set('agent', agentConfig);
      const entry = makeSubAgentEntry({ parentThreadId: 'parent-h', dispatchGroupId: 'group-h' });
      const { agent, configs } = spyStreamEventsConfig(fakeAgent(COMPLETE_TASK_DONE_EVENTS));

      await executeTask(entry, { buildSubAgentAgent: fakeBuildSubAgentAgent(agent) });

      expect(configs).to.have.length(1);
      expect((configs[0] as { recursionLimit: number }).recursionLimit).to.equal(
        resolveRunBudget('subAgent', agentConfig).backstop,
      );
    });
  });

  describe('Placement Review Task (origin=agent, no role, no parent) runs as an ordinary task', () => {
    afterEach(() => {
      configManager.set('agent', { roles: {} });
    });

    function makePlacementEntry(): QueueEntryWithTask {
      // Mirrors after-agent.ts's createPlacementReviewTask.
      const task = store.createTask({
        title: 'Wiki placement: Grafana',
        assignedTo: 'agent',
        origin: 'agent',
      });
      store.patchTask(task.id, { status: 'ready', assignedTo: 'agent' });
      store.enqueueTask(task.id, { triggerSource: 'agent' });
      return store.dequeueNext()! as QueueEntryWithTask;
    }

    it('runs on the ordinary task builder, not the sub-agent builder, and does not need a Role [orchestration]', async () => {
      configManager.set('agent', { roles: {} });
      const entry = makePlacementEntry();
      let taskBuilderCalled = false;
      let subAgentBuilderCalled = false;

      await executeTask(entry, {
        buildTaskAgent: ((...args: unknown[]) => {
          taskBuilderCalled = true;
          return fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS))(
            ...(args as Parameters<typeof buildTaskAgent>),
          );
        }) as typeof buildTaskAgent,
        buildSubAgentAgent: ((...args: unknown[]) => {
          subAgentBuilderCalled = true;
          return fakeBuildSubAgentAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS))(
            ...(args as Parameters<typeof buildSubAgentAgent>),
          );
        }) as typeof buildSubAgentAgent,
      });

      expect(taskBuilderCalled, 'ordinary builder (has ask_user) must be used').to.equal(true);
      expect(subAgentBuilderCalled, 'sub-agent builder has no ask_user').to.equal(false);
      expect(store.getTask(entry.task.id)!.status).to.equal('done');
      expect(store.getQueueEntry(entry.id)!.summary ?? '').to.not.include('no longer exists');
    });

    it('sizes the Backstop from the shared env.agent.recursionLimit, not subAgentRecursionLimit [orchestration]', async () => {
      const agentConfig = { roles: {}, subAgentRecursionLimit: 7, recursionLimit: 999 };
      configManager.set('agent', agentConfig);
      const entry = makePlacementEntry();
      const { agent, configs } = spyStreamEventsConfig(fakeAgent(COMPLETE_TASK_DONE_EVENTS));

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect((configs[0] as { recursionLimit: number }).recursionLimit).to.equal(
        resolveRunBudget('standard', agentConfig).backstop,
      );
    });
  });

  describe('StagnationLimitError on a non-sub-agent task (defensive case)', () => {
    it("still fails the task cleanly if a StagnationLimitError somehow reaches a plain origin='user' task", async () => {
      const entry = makeGlobalEntry('Ordinary task');
      const stagnationError = Object.assign(new Error('Stagnation limit reached'), {
        name: 'StagnationLimitError',
        summary: 'Reached a long unbroken tool-call streak with no check-in.',
        reason: 'streak',
      });
      const agent = fakeThrowingAgent([], stagnationError);

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect(store.getTask(entry.task.id)!.status).to.equal('failed');
      expect(
        store.getQueueEntry(entry.id)!.failureReason,
        'StagnationLimitError always classifies as loop_guard_exhausted, regardless of origin',
      ).to.equal('loop_guard_exhausted');
    });
  });

  describe('MalformedToolCallError (Leaked Tool Call repair failed, #479)', () => {
    it(`ends the run failed with failure_reason 'malformed_tool_call', naming the tool ${'[orchestration]'}`, async () => {
      const entry = makeGlobalEntry('Ordinary task');
      const agent = fakeThrowingAgent([], new MalformedToolCallError('use_mcp_tools'));

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect(store.getTask(entry.task.id)!.status).to.equal('failed');
      const run = store.getQueueEntry(entry.id)!;
      expect(run.failureReason).to.equal('malformed_tool_call');
      expect(run.summary, 'the summary says why, not the generic stalled text').to.include(
        'use_mcp_tools',
      );
    });

    it(`is not an Exhausted Run, so it never starts an Exhaustion Streak ${'[orchestration]'}`, async () => {
      const entry = makeGlobalEntry('Ordinary task');
      const agent = fakeThrowingAgent([], new MalformedToolCallError('use_mcp_tools'));

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect(store.exhaustionStreaks([entry.task.id]).has(entry.task.id)).to.equal(false);
    });
  });

  describe("streamEvents' recursionLimit for an ordinary task (ADR-0062)", () => {
    afterEach(() => {
      configManager.set('agent', { roles: {} });
    });

    it("sizes the Backstop from the shared env.agent.recursionLimit, not subAgentRecursionLimit, for an origin='user' task", async () => {
      const agentConfig = { roles: {}, subAgentRecursionLimit: 7, recursionLimit: 999 };
      configManager.set('agent', agentConfig);
      const entry = makeGlobalEntry('Ordinary task');
      const { agent, configs } = spyStreamEventsConfig(fakeAgent(COMPLETE_TASK_DONE_EVENTS));

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect(configs).to.have.length(1);
      expect((configs[0] as { recursionLimit: number }).recursionLimit).to.equal(
        resolveRunBudget('standard', agentConfig).backstop,
      );
    });
  });

  describe('Exhaustion Cap (ADR-0056)', () => {
    function rerun(taskId: string): QueueEntryWithTask {
      store.patchTask(taskId, { status: 'ready' });
      store.enqueueTask(taskId);
      return store.dequeueNext()! as QueueEntryWithTask;
    }

    const recursionError = () =>
      Object.assign(new Error('Recursion limit reached'), { name: 'GraphRecursionError' });
    const contextBudgetError = () =>
      Object.assign(new Error('Turn Overflow: even fully truncated tool output does not fit.'), {
        name: 'ContextBudgetExceededError',
      });

    it('classifies a first GraphRecursionError failure as out_of_steps, with no Hand-Off Cause [orchestration]', async () => {
      const entry = makeGlobalEntry('Fix the flaky test');
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], recursionError())),
      });

      const row = store.getQueueEntry(entry.id)!;
      expect(row.status).to.equal('failed');
      expect(row.failureReason).to.equal('out_of_steps');
      expect(row.handoffReason).to.equal(null);
    });

    it('classifies a first ContextBudgetExceededError failure as turn_overflow [orchestration]', async () => {
      const entry = makeGlobalEntry('Fix the flaky test');
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], contextBudgetError())),
      });

      expect(store.getQueueEntry(entry.id)!.failureReason).to.equal('turn_overflow');
    });

    it('classifies a first non-Exhausted failure as other [orchestration]', async () => {
      const entry = makeGlobalEntry('Fix the flaky test');
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([])) });

      expect(store.getQueueEntry(entry.id)!.failureReason).to.equal('other');
    });

    it(
      'hands off to the user, with Hand-Off Cause exhaustion_cap, when the Narrowed Retry ' +
        'also hits a hard limit with unchanged scope [orchestration]',
      async () => {
        const first = makeGlobalEntry('Fix the flaky test');
        await executeTask(first, {
          buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], recursionError())),
        });

        const second = rerun(first.task.id);
        await executeTask(second, {
          buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], contextBudgetError())),
        });

        const row = store.getQueueEntry(second.id)!;
        expect(row.status).to.equal('handed_off');
        expect(row.failureReason).to.equal('turn_overflow');
        expect(row.handoffReason).to.equal('exhaustion_cap');
        expect(store.getTask(first.task.id)!.status, 'settles to blocked, not handed_off').to.equal(
          'blocked',
        );
      },
    );

    it('does not cap a Narrowed Retry that fails for an unrelated (non-Exhausted) reason [orchestration]', async () => {
      const first = makeGlobalEntry('Fix the flaky test');
      await executeTask(first, {
        buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], recursionError())),
      });

      const second = rerun(first.task.id);
      await executeTask(second, { buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([])) });

      const row = store.getQueueEntry(second.id)!;
      expect(row.status).to.equal('failed');
      expect(row.failureReason).to.equal('other');
      expect(row.handoffReason).to.equal(null);
    });

    it('does not cap a Narrowed Retry that hits the same limit after the scope was edited [orchestration]', async () => {
      const first = makeGlobalEntry('Fix the flaky test');
      await executeTask(first, {
        buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], recursionError())),
      });

      store.patchTask(first.task.id, { title: 'Fix the flaky test (narrowed to the login spec)' });
      const second = rerun(first.task.id);
      await executeTask(second, {
        buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], recursionError())),
      });

      const row = store.getQueueEntry(second.id)!;
      expect(row.status, 'a changed scope is not a Narrowed Retry, so no cap applies').to.equal(
        'failed',
      );
      expect(row.handoffReason).to.equal(null);
    });

    it(
      "builds the Narrowed Retry's condensed summary via the injected seam, persists it, " +
        'and carries it into the retry kickoff [orchestration]',
      async () => {
        const first = makeGlobalEntry('Fix the flaky test');
        await executeTask(first, {
          buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], recursionError())),
        });

        const second = rerun(first.task.id);
        let seenArgs: unknown[] | null = null;
        const fakeBuildNarrowedRetryContext: typeof buildNarrowedRetryContext = async (...args) => {
          seenArgs = args;
          return 'Tried rewriting the comparator; the race is in the setup fixture.';
        };
        const capture: { input: unknown } = { input: null };
        await executeTask(second, {
          buildTaskAgent: fakeBuildTaskAgent(fakeCapturingAgent([], capture)),
          buildNarrowedRetryContext: fakeBuildNarrowedRetryContext,
        });

        expect(seenArgs, 'the seam was invoked').to.not.equal(null);
        expect(store.getQueueEntry(second.id)!.retryContext).to.equal(
          'Tried rewriting the comparator; the race is in the setup fixture.',
        );
        const content = (capture.input as { messages: { content: string }[] }).messages[0]!.content;
        expect(content).to.include('This is a Narrowed Retry');
        expect(content).to.include(
          '"Tried rewriting the comparator; the race is in the setup fixture."',
        );
      },
    );

    it('does not build a Narrowed Retry context on a first run (no streak yet) [orchestration]', async () => {
      let called = false;
      const spy: typeof buildNarrowedRetryContext = async (...args) => {
        called = true;
        return buildNarrowedRetryContext(...args);
      };
      const entry = makeGlobalEntry('Fix the flaky test');

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([], recursionError())),
        buildNarrowedRetryContext: spy,
      });

      expect(
        called,
        'isNarrowedRetry is false on a first run, so the seam is never reached',
      ).to.equal(false);
    });

    it("sets Hand-Off Cause 'agent_requested' when hand_off_task settles the run [orchestration]", async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(
          fakeAgent([], { kind: 'free_text', question: 'Which region should I use?' }),
        ),
      });
      store.patchTask(entry.task.id, { status: 'ready', assignedTo: 'agent' });
      store.resumePausedEntry(entry.id);
      const resumed = store.dequeueNext()! as QueueEntryWithTask;

      await executeTask(resumed, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(HAND_OFF_TASK_EVENTS)),
      });

      expect(store.getQueueEntry(entry.id)!.handoffReason).to.equal('agent_requested');
    });

    it(
      "settles a run to handed_off (not failed) with Hand-Off Cause 'awaiting_user_action' " +
        'when block_on_user_action is accepted (issue #367) [orchestration]',
      async () => {
        const entry = makeGlobalEntry();

        await executeTask(entry, {
          buildTaskAgent: fakeBuildTaskAgent(fakeAgent(BLOCK_ON_USER_ACTION_EVENTS)),
        });

        expect(store.getQueueEntry(entry.id)!.status).to.equal('handed_off');
        expect(store.getQueueEntry(entry.id)!.handoffReason).to.equal('awaiting_user_action');
        expect(store.getQueueEntry(entry.id)!.summary).to.equal(
          'Complete the OAuth consent flow and drop credentials.json in config/.',
        );
        expect(
          store.getTask(entry.task.id)!.status,
          'settles to blocked, same bucket every Hand-Off Cause settles to',
        ).to.equal('blocked');
      },
    );

    describe("cancelling the owning Workspace's pending wake-up (ADR-0059)", () => {
      let wakeups: ReturnType<typeof getWakeupStore>;

      beforeEach(() => {
        bootWakeupStore(db);
        bootWakeupRegistry({
          // No real timers in this suite — these tests only ever call
          // schedule()/getPending() directly and assert on cancel(), never
          // let a wake-up actually fire.
          setTimer: () => 0,
          clearTimer: () => {},
          deliver: async () => {
            throw new Error('a wake-up should never fire in this suite');
          },
        });
        wakeups = getWakeupStore();
      });

      it('cancels a wake-up pending on the owning Workspace chat thread [orchestration]', async () => {
        const { entry, workspaceId } = makeWorkspaceEntry();
        // Give the Workspace a chat thread with a wake-up already pending on
        // it, as if an earlier chat turn had scheduled one — ensureWorkspaceChatThread()
        // only mints a fresh thread when none exists yet, so this one is
        // reused rather than overwritten.
        const workspaceThreadId = 'ws-thread-1';
        store.patchWorkspace(workspaceId, { threadId: workspaceThreadId });
        threadStore.upsertThreadOnFirstMessage(workspaceThreadId, 'W', 'workspace-chat');
        const pending = wakeups.schedule({
          threadId: workspaceThreadId,
          note: 'Check back on the gmail-labeler goal.',
          fireAt: new Date(Date.now() + 60_000),
          chainDepth: 1,
        });

        await executeTask(entry, {
          buildTaskAgent: fakeBuildTaskAgent(fakeAgent(BLOCK_ON_USER_ACTION_EVENTS)),
        });

        expect(wakeups.getPending(workspaceThreadId), 'the wake-up is no longer pending').to.equal(
          null,
        );
        const settled = wakeups.get(pending.id)!;
        expect(settled.status).to.equal('cancelled');
        expect(settled.settledBy).to.equal('externally_blocked_handoff');
      });

      it('no-ops cleanly when the Task is workspace-less [orchestration]', async () => {
        const entry = makeGlobalEntry();

        await executeTask(entry, {
          buildTaskAgent: fakeBuildTaskAgent(fakeAgent(BLOCK_ON_USER_ACTION_EVENTS)),
        });

        expect(store.getQueueEntry(entry.id)!.status).to.equal('handed_off');
      });

      it('no-ops cleanly when nothing is pending on the Workspace thread [orchestration]', async () => {
        const { entry } = makeWorkspaceEntry();

        await executeTask(entry, {
          buildTaskAgent: fakeBuildTaskAgent(fakeAgent(BLOCK_ON_USER_ACTION_EVENTS)),
        });

        expect(store.getQueueEntry(entry.id)!.status).to.equal('handed_off');
      });
    });
  });

  describe('GraphInterrupt escaping as a thrown exception (regression)', () => {
    // Reproduces the production bug: shell_exec's interrupt() call surfaces
    // as a thrown GraphInterrupt mid-stream (not a graceful pipeEvents
    // return), which used to fall into the generic catch-all and mark the
    // task 'failed' — silently losing the approval request. See this
    // branch's own comment in task-execution.ts for the fix.
    it('sets waiting_on_user and persists the approval prompt on a shell_approval-shaped GraphInterrupt', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeGraphInterruptAgent(
        [{ event: 'on_chat_model_stream', data: { chunk: { content: 'Running the command...' } } }],
        { kind: 'shell_approval', command: 'npm install', reason: 'Install dependencies' },
      );

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(task.status).to.equal('waiting_on_user');
      expect(task.assignedTo).to.equal('user');
      // The queue row is parked, not closed — same as the graceful
      // (non-throwing) interrupt path.
      const queueEntry = store.listQueue().find((q) => q.id === entry.id);
      expect(queueEntry, 'expected the queue row to still exist, parked').to.not.equal(undefined);
      expect(queueEntry!.status).to.equal('paused');
      expect(queueEntry!.pauseReason).to.equal('chat');

      const messages = threadStore.getThreadMessages(runThreadOf(entry));
      const hitlRow = messages.find((m) => m.kind === 'hitl_prompt');
      expect(hitlRow, 'expected a persisted hitl_prompt row').to.not.equal(undefined);
      const payload = hitlRow!.payload as Record<string, unknown>;
      expect(payload.taskId).to.equal(task.id);
      expect(payload.promptKind).to.equal('shell_approval');
      expect(payload.command).to.equal('npm install');

      // The pre-interrupt partial content must be preserved in full, not
      // discarded or truncated — pipeEvents' catch block now drains
      // flushDelta's withheld safe-margin tail before throwing, so this is
      // an exact match rather than a prefix (see stream-handler.ts's
      // SAFE_MARGIN).
      const assistantRow = messages.find((m) => m.kind === 'assistant' && m.status === 'done');
      expect(assistantRow, 'expected the partial assistant turn to be finalized').to.not.equal(
        undefined,
      );
      const partialContent = (assistantRow!.payload as Record<string, unknown>).content as string;
      expect(partialContent).to.equal('Running the command...');
    });

    it('records the end task_run_marker with outcome waiting_on_user', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeGraphInterruptAgent([], { kind: 'shell_approval', command: 'ls' });

      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const markers = threadStore
        .getThreadMessages(runThreadOf(entry))
        .filter((m) => m.kind === 'task_run_marker');
      const end = markers.find((m) => (m.payload as Record<string, unknown>).phase === 'end');
      expect(end, 'expected an end marker').to.not.equal(undefined);
      expect((end!.payload as Record<string, unknown>).outcome).to.equal('waiting_on_user');
    });

    it('falls back to failed (without throwing) when the error name matches but carries no interrupt', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeGraphInterruptAgent([], null);

      let threw = false;
      try {
        await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });
      } catch {
        threw = true;
      }
      expect(threw).to.equal(false);

      const task = store.getTask(entry.task.id)!;
      expect(task.status).to.equal('failed');
      expect(store.listQueue().find((q) => q.id === entry.id)).to.equal(undefined);
      // The board summary must name the specific cause (no interrupt found in
      // checkpoint state) rather than the old one-size-fits-all string, which
      // was indistinguishable from a genuine persistence failure — see
      // task-execution.ts's GraphInterrupt branch.
      const queueEntry = store.getQueueEntry(entry.id)!;
      expect(queueEntry.summary).to.include('checkpoint had no pending interrupt');
    });

    it('falls back to failed with a specific summary when the hitl_prompt fails to persist', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeGraphInterruptAgent([], { kind: 'shell_approval', command: 'ls' });

      // Surgical failure: everything thread-message-writer.ts writes before
      // the interrupt (task_run_marker, the assistant 'streaming' row) is
      // wrapped in that module's own safe() and swallows errors silently —
      // recordHitlPrompt's insertMessage() call is deliberately the one
      // exception (see stream-handler.ts's dispatchHitlPrompt), so stubbing
      // just the hitl_prompt insert reproduces a real DB write failure at
      // exactly that point without derailing thread/run setup beforehand.
      const originalInsertMessage = threadStore.insertMessage.bind(threadStore);
      threadStore.insertMessage = ((threadId, message) => {
        if (message.kind === 'hitl_prompt') {
          throw new Error('simulated hitl_prompt insert failure');
        }
        return originalInsertMessage(threadId, message);
      }) as typeof threadStore.insertMessage;

      try {
        await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });
      } finally {
        threadStore.insertMessage = originalInsertMessage;
      }

      const task = store.getTask(entry.task.id)!;
      expect(task.status).to.equal('failed');
      const queueEntry = store.getQueueEntry(entry.id)!;
      expect(queueEntry.summary).to.include('Could not save the approval prompt');
      expect(queueEntry.summary).to.include('simulated hitl_prompt insert failure');
    });
  });

  // A workspace-scoped task shares its LangGraph checkpoint thread_id with
  // the workspace's own interactive chat, and dequeueNext()'s per-scope
  // serialization excludes origin='agent' rows — either way, two runs could
  // previously race the same thread_id's agent.streamEvents() call and lose
  // a parked interrupt. executeTask() now checks the same per-thread mutex
  // (active-sse-writer.ts) every interactive handler already respects, and
  // defers via runOnceThreadFree() (pending-thread-turns.ts) instead of
  // racing. See this session's design doc for the full diagnosis.
  describe('thread-mutex serialization (regression)', () => {
    // A pre-assigned, known thread id (rather than one executeTask mints
    // itself) so the mutex can be seeded busy *before* calling executeTask.
    const THREAD_ID = 'preassigned-thread-for-mutex-test';

    afterEach(() => {
      clearActiveSseWriter(THREAD_ID);
      configManager.set('agent', { roles: {} });
    });

    // A run that already has its thread (e.g. one continuing after a HITL
    // answer) — the only way a run's thread can already be busy.
    function makeGlobalEntryOnThread(threadId: string, title = 'Global task'): QueueEntryWithTask {
      const task = store.createTask({ title, assignedTo: 'agent' });
      store.patchTask(task.id, { status: 'ready' });
      const queued = store.enqueueTask(task.id);
      store.setQueueEntryThread(queued.id, threadId);
      return store.dequeueNext()! as QueueEntryWithTask;
    }

    it('defers execution until the thread mutex clears, then completes normally', async () => {
      const entry = makeGlobalEntryOnThread(THREAD_ID);
      setActiveSseWriter(THREAD_ID, () => {});

      // A global task's own thread-resolution preamble (registerTaskAbort +
      // the synchronous threadId branch — no `await` in it) runs fully
      // synchronously, so by the time this call returns its pending
      // promise, executeTask has already reached the mutex check and
      // queued itself — no timing hack needed to prove it deferred rather
      // than racing.
      const runPromise = executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      // Still held — claimed 'running' by dequeueNext(), but not advanced
      // any further since runClaimed() hasn't started yet.
      expect(store.getTask(entry.task.id)!.status).to.equal('running');

      clearActiveSseWriter(THREAD_ID);
      drainPendingTurns(THREAD_ID);
      await runPromise;

      expect(store.getTask(entry.task.id)!.status).to.equal('done');
    });

    it('runs immediately with no deferral when the thread mutex is already free', async () => {
      const entry = makeGlobalEntryOnThread(THREAD_ID);

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(store.getTask(entry.task.id)!.status).to.equal('done');
      expect(getActiveSseWriter(THREAD_ID)).to.equal(undefined);
    });

    it('a workspace-scoped sub-agent run no longer waits on a busy workspace chat thread — it has its own [orchestration]', async () => {
      // Runs used to execute inside the workspace's shared chat thread, so a
      // sub-agent (which dequeueNext()'s scope guard doesn't serialize) had
      // to defer behind a live chat turn. With one thread per run there is
      // nothing shared left to race on.
      configManager.set('agent', { roles: { researcher: {} } });
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      store.patchWorkspace(workspace.id, { threadId: THREAD_ID });
      store.createSubAgentTask({
        role: 'researcher',
        goal: 'Do something',
        parentThreadId: 'parent-thread',
        dispatchGroupId: 'group-1',
        workspaceId: workspace.id,
      });
      const entry = store.dequeueNext()! as QueueEntryWithTask;
      expect(entry.task.origin).to.equal('agent');

      setActiveSseWriter(THREAD_ID, () => {});
      await executeTask(entry, {
        buildSubAgentAgent: fakeBuildSubAgentAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(store.getTask(entry.task.id)!.status).to.equal('done');
      expect(runThreadOf(entry)).to.not.equal(THREAD_ID);
    });

    it('ends cancelled (not failed) when cancelled while still queued behind a busy thread', async () => {
      const entry = makeGlobalEntryOnThread(THREAD_ID);
      setActiveSseWriter(THREAD_ID, () => {});

      const runPromise = executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakePreAbortedAgent()),
      });

      // Cancel while still queued (not yet running) — registerTaskAbort()
      // already ran synchronously before the mutex check, so the abort
      // entry exists even though runClaimed() hasn't started yet.
      const abortEntry = getTaskAbort(entry.id);
      expect(abortEntry, 'expected an abort entry to exist while queued').to.not.equal(undefined);
      setAbortIntent(entry.id, 'cancel');
      abortEntry!.controller.abort();

      clearActiveSseWriter(THREAD_ID);
      drainPendingTurns(THREAD_ID);
      await runPromise;

      expect(store.getTask(entry.task.id)!.status).to.equal('cancelled');
    });
  });

  // Regression coverage for the live-events broadcast hook added to
  // executeTask()'s finally block (see
  // docs/superpowers/specs/2026-09-23-live-event-broadcast-design.md) — a
  // separate describe block re-driving the same fake-agent scenarios as the
  // tests above, purely to assert the right broadcast() call, so a
  // broadcast-wiring regression doesn't get buried inside an unrelated
  // assertion. Uses the real registry (broadcast.ts), same as
  // task-scheduler.test.ts's equivalent coverage, rather than stubbing the
  // module import.
  describe('broadcast wiring (live events)', () => {
    let received: AppBroadcastEvent[];
    let writer: (event: AppBroadcastEvent) => void;

    beforeEach(() => {
      received = [];
      // Excludes provider_activity_update — this suite's exhaustive
      // assertions are about task-run lifecycle broadcasts specifically; a
      // real ProviderQueue.withSlot() call (now wired with caller identity)
      // also fires that event on every real acquire/release, which is its
      // own, separately-tested concern (provider-queue.test.ts).
      writer = (event) => {
        if (event.type !== 'provider_activity_update') received.push(event);
      };
      registerBroadcastClient(writer);
    });

    afterEach(() => {
      unregisterBroadcastClient(writer);
    });

    it('broadcasts task_completed with outcome "done" when complete_task succeeds', async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const task = store.getTask(entry.task.id)!;
      expect(received).to.deep.equal([
        { type: 'task_started', threadId: runThreadOf(entry), taskId: task.id },
        { type: 'task_completed', threadId: runThreadOf(entry), taskId: task.id, outcome: 'done' },
        // Every run releases its thread through endThreadTurn().
        { type: 'thread_turn_completed', threadId: runThreadOf(entry) },
      ]);
    });

    it('broadcasts task_completed with outcome "failed" when complete_task reports failure', async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_FAILED_EVENTS)),
      });

      const task = store.getTask(entry.task.id)!;
      expect(received).to.deep.equal([
        { type: 'task_started', threadId: runThreadOf(entry), taskId: task.id },
        {
          type: 'task_completed',
          threadId: runThreadOf(entry),
          taskId: task.id,
          outcome: 'failed',
        },
        // Every run releases its thread through endThreadTurn().
        { type: 'thread_turn_completed', threadId: runThreadOf(entry) },
      ]);
    });

    it('broadcasts task_completed with outcome "failed" when the agent stops without calling complete_task', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeAgent([
        { event: 'on_chat_model_stream', data: { chunk: { content: 'Still thinking...' } } },
      ]);
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(received).to.deep.equal([
        { type: 'task_started', threadId: runThreadOf(entry), taskId: task.id },
        {
          type: 'task_completed',
          threadId: runThreadOf(entry),
          taskId: task.id,
          outcome: 'failed',
        },
        // Every run releases its thread through endThreadTurn().
        { type: 'thread_turn_completed', threadId: runThreadOf(entry) },
      ]);
    });

    it('broadcasts hitl_prompt on a graceful (non-throwing) interrupt', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeAgent([], { kind: 'free_text', question: 'Which domain?' });
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(received).to.deep.equal([
        { type: 'task_started', threadId: runThreadOf(entry), taskId: task.id },
        { type: 'hitl_prompt', threadId: runThreadOf(entry), taskId: task.id },
        // Every run releases its thread through endThreadTurn().
        { type: 'thread_turn_completed', threadId: runThreadOf(entry) },
      ]);
    });

    it('broadcasts hitl_prompt on a thrown GraphInterrupt', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeGraphInterruptAgent([], { kind: 'shell_approval', command: 'ls' });
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(received).to.deep.equal([
        { type: 'task_started', threadId: runThreadOf(entry), taskId: task.id },
        { type: 'hitl_prompt', threadId: runThreadOf(entry), taskId: task.id },
        // Every run releases its thread through endThreadTurn().
        { type: 'thread_turn_completed', threadId: runThreadOf(entry) },
      ]);
    });

    it('broadcasts task_completed with outcome "cancelled" on a cancel-intent abort', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeAbortingAgent(entry.id, 'cancel');
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(received).to.deep.equal([
        { type: 'task_started', threadId: runThreadOf(entry), taskId: task.id },
        {
          type: 'task_completed',
          threadId: runThreadOf(entry),
          taskId: task.id,
          outcome: 'cancelled',
        },
        // Every run releases its thread through endThreadTurn().
        { type: 'thread_turn_completed', threadId: runThreadOf(entry) },
      ]);
    });

    it('broadcasts task_started but no terminal event on a pause-intent abort ("blocked" has no thread-side content)', async () => {
      const entry = makeGlobalEntry();
      const agent = fakeAbortingAgent(entry.id, 'pause');
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      const task = store.getTask(entry.task.id)!;
      expect(received).to.deep.equal([
        { type: 'task_started', threadId: runThreadOf(entry), taskId: task.id },
        // Every run releases its thread through endThreadTurn().
        { type: 'thread_turn_completed', threadId: runThreadOf(entry) },
      ]);
    });
  });

  describe('shared task progress record (issue #302)', () => {
    // A real repo is needed (not the '/tmp/w' fake path other tests use) —
    // recordTaskProgress's git helpers actually shell out, unlike
    // buildWorkspaceContext which tolerates a missing directory.
    function initGitRepo(repoDir: string): void {
      execFileSync('git', ['init'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
      execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: repoDir });
      writeFileSync(join(repoDir, 'README.md'), 'hello\n');
      execFileSync('git', ['add', '.'], { cwd: repoDir });
      execFileSync('git', ['commit', '-m', 'initial'], { cwd: repoDir });
    }

    function makeTrackedWorkspaceEntry(
      opts: { title?: string; trackerType?: string; trackerId?: string } = {},
    ): { entry: QueueEntryWithTask; workspaceId: string } {
      const repoDir = mkdtempSync(join(tmpdir(), 'task-progress-repo-'));
      initGitRepo(repoDir);
      const workspace = store.createWorkspace({ name: 'W', location: repoDir });
      const task = store.createTask({
        title: opts.title ?? 'Tracked task',
        assignedTo: 'agent',
        workspaceId: workspace.id,
        trackerType: opts.trackerType ?? 'github',
        trackerId: opts.trackerId ?? 'issue-250',
      });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      return { entry: store.dequeueNext()! as QueueEntryWithTask, workspaceId: workspace.id };
    }

    it('records a progress entry when complete_task fires for a tracker-linked task', async () => {
      const { entry } = makeTrackedWorkspaceEntry({ trackerId: 'issue-301' });
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const entries = store.listTaskProgressEntries('github', 'issue-301');
      expect(entries).to.have.length(1);
      expect(entries[0].outcome).to.equal('done');
      expect(entries[0].summary).to.equal('Wrote the page.');
      expect(entries[0].taskId).to.equal(entry.task.id);
      expect(entries[0].commitShas).to.deep.equal([]);
    });

    it('records a failed progress entry when the agent stops without calling complete_task', async () => {
      const { entry } = makeTrackedWorkspaceEntry({ trackerId: 'issue-302' });
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent([])),
      });

      const entries = store.listTaskProgressEntries('github', 'issue-302');
      expect(entries).to.have.length(1);
      expect(entries[0].outcome).to.equal('failed');
      expect(entries[0].summary).to.match(/^Stopped without completing/);
    });

    it('records a failed progress entry via the finishFailedRun catch-all path', async () => {
      const { entry } = makeTrackedWorkspaceEntry({ trackerId: 'issue-303' });
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([])) });

      const entries = store.listTaskProgressEntries('github', 'issue-303');
      expect(entries).to.have.length(1);
      expect(entries[0].outcome).to.equal('failed');
    });

    it('does not record a progress entry for a cancelled run', async () => {
      const { entry } = makeTrackedWorkspaceEntry({ trackerId: 'issue-304' });
      const agent = fakeAbortingAgent(entry.id, 'cancel');
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect(store.listTaskProgressEntries('github', 'issue-304')).to.have.length(0);
    });

    it('does not record a progress entry for a paused (blocked) run', async () => {
      const { entry } = makeTrackedWorkspaceEntry({ trackerId: 'issue-305' });
      const agent = fakeAbortingAgent(entry.id, 'pause');
      await executeTask(entry, { buildTaskAgent: fakeBuildTaskAgent(agent) });

      expect(store.listTaskProgressEntries('github', 'issue-305')).to.have.length(0);
    });

    it('does not record anything for a task with no tracker link, and still completes normally', async () => {
      const repoDir = mkdtempSync(join(tmpdir(), 'task-progress-repo-'));
      initGitRepo(repoDir);
      const workspace = store.createWorkspace({ name: 'W-untracked', location: repoDir });
      const task = store.createTask({
        title: 'Untracked',
        assignedTo: 'agent',
        workspaceId: workspace.id,
      });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      const entry = store.dequeueNext()! as QueueEntryWithTask;

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(store.getTask(task.id)!.status).to.equal('done');
    });

    it('does not record anything for an Inbox (no-workspace) task, even with a tracker link set', async () => {
      const task = store.createTask({
        title: 'Inbox tracked task',
        assignedTo: 'agent',
        trackerType: 'github',
        trackerId: 'issue-306',
      });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      const entry = store.dequeueNext()! as QueueEntryWithTask;

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(store.listTaskProgressEntries('github', 'issue-306')).to.have.length(0);
      expect(store.getTask(task.id)!.status).to.equal('done');
    });

    it("includes a completed sibling's progress in a second tracker-linked task's kickoff message", async () => {
      const repoDir = mkdtempSync(join(tmpdir(), 'task-progress-repo-'));
      initGitRepo(repoDir);
      const workspace = store.createWorkspace({ name: 'W-siblings', location: repoDir });

      const firstTask = store.createTask({
        title: 'First task',
        assignedTo: 'agent',
        workspaceId: workspace.id,
        trackerType: 'github',
        trackerId: 'issue-999',
      });
      store.patchTask(firstTask.id, { status: 'ready' });
      store.enqueueTask(firstTask.id);
      await executeTask(store.dequeueNext()! as QueueEntryWithTask, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const secondTask = store.createTask({
        title: 'Second task',
        assignedTo: 'agent',
        workspaceId: workspace.id,
        trackerType: 'github',
        trackerId: 'issue-999',
      });
      store.patchTask(secondTask.id, { status: 'ready' });
      store.enqueueTask(secondTask.id);
      const secondEntry = store.dequeueNext()! as QueueEntryWithTask;

      const capture: { input: unknown } = { input: undefined };
      await executeTask(secondEntry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeCapturingAgent(COMPLETE_TASK_DONE_EVENTS, capture)),
      });

      const input = capture.input as { messages: { role: string; content: string }[] };
      expect(input.messages[0].content).to.include('Related work on this feature');
      expect(input.messages[0].content).to.include('"First task"');
      expect(input.messages[0].content).to.include('Wrote the page.');
    });
  });

  describe('Task Files (workspace-task-files design)', () => {
    let workspaceDir: string;

    beforeEach(() => {
      workspaceDir = mkdtempSync(join(tmpdir(), 'task-files-workspace-'));
    });

    afterEach(() => {
      rmSync(workspaceDir, { recursive: true, force: true });
      configManager.set('agent', { roles: {} });
    });

    function makeFileEligibleEntry(
      opts: {
        title?: string;
        origin?: 'user' | 'agent';
        // A real Sub-Agent Task is origin='agent' with a dispatching parent
        // (see isSubAgentTask()) — origin='agent' alone is a Placement Review
        // Task, which is an ordinary task and does get a Task File.
        subAgent?: { parentThreadId: string; role: string };
      } = {},
    ): QueueEntryWithTask {
      const workspace = store.createWorkspace({ name: 'W', location: workspaceDir });
      if (opts.subAgent) {
        threadStore.upsertThreadOnFirstMessage(opts.subAgent.parentThreadId, 'Parent', 'chat');
      }
      const task = store.createTask({
        title: opts.title ?? 'Task File task',
        assignedTo: 'agent',
        workspaceId: workspace.id,
        origin: opts.subAgent ? 'agent' : opts.origin,
        parentThreadId: opts.subAgent?.parentThreadId,
        dispatchGroupId: opts.subAgent ? 'group-tf' : undefined,
        role: opts.subAgent?.role,
      });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      return store.dequeueNext()! as QueueEntryWithTask;
    }

    it("creates a Task File, persists taskFilePath, and reuses complete_task's summary as Task Outcome", async () => {
      const entry = makeFileEligibleEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const task = store.getTask(entry.task.id)!;
      expect(task.taskFilePath).to.be.a('string');
      expect(task.taskFilePath).to.match(/^\.hashbrown\/tasks\/\d{14}-.+\.md$/);

      const { state, historyGap } = await loadTaskState(join(workspaceDir, task.taskFilePath!));
      expect(historyGap).to.equal(false);
      expect(state.outcome).to.equal('Wrote the page.');
    });

    it('is skipped entirely for an Inbox (no-workspace) task', async () => {
      const entry = makeGlobalEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(store.getTask(entry.task.id)!.taskFilePath).to.equal(null);
    });

    it("is skipped entirely for a Sub-Agent Task (origin: 'agent' with a parent), even though it has a workspace", async () => {
      configManager.set('agent', { roles: { researcher: {} } });
      const entry = makeFileEligibleEntry({
        subAgent: { parentThreadId: 'parent-tf', role: 'researcher' },
      });
      await executeTask(entry, {
        buildSubAgentAgent: fakeBuildSubAgentAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(store.getTask(entry.task.id)!.taskFilePath).to.equal(null);
    });

    it("gets a Task File for a Placement Review Task (origin: 'agent' with no parent), since it is an ordinary task", async () => {
      const entry = makeFileEligibleEntry({ origin: 'agent' });
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      expect(store.getTask(entry.task.id)!.taskFilePath).to.be.a('string');
    });

    it("never appears in another task's Previous Tasks list (Sub-Agent Task)", async () => {
      configManager.set('agent', { roles: { researcher: {} } });
      const subAgentEntry = makeFileEligibleEntry({
        title: 'Helper',
        subAgent: { parentThreadId: 'parent-tf2', role: 'researcher' },
      });
      await executeTask(subAgentEntry, {
        buildSubAgentAgent: fakeBuildSubAgentAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });
      const workspace = store.getWorkspace(subAgentEntry.task.workspaceId!)!;

      const task = store.createTask({
        title: 'Real task',
        assignedTo: 'agent',
        workspaceId: workspace.id,
      });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      await executeTask(store.dequeueNext()! as QueueEntryWithTask, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const files = await listWorkspaceTaskFiles(workspaceDir, task.id);
      expect(files.map((f) => f.taskId)).to.not.include(subAgentEntry.task.id);
    });

    it('records a visible history-gap note when an existing taskFilePath no longer resolves to a real file', async () => {
      const workspace = store.createWorkspace({ name: 'W', location: workspaceDir });
      const task = store.createTask({
        title: 'Has a stale path',
        assignedTo: 'agent',
        workspaceId: workspace.id,
      });
      store.patchTask(task.id, {
        status: 'ready',
        taskFilePath: '.hashbrown/tasks/20200101000000-missing.md',
      });
      store.enqueueTask(task.id);
      const entry = store.dequeueNext()! as QueueEntryWithTask;

      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
      });

      const { state } = await loadTaskState(
        join(workspaceDir, '.hashbrown/tasks/20200101000000-missing.md'),
      );
      expect(state.notes.flat()).to.include(
        'History could not be read — the previous Task File was missing or unreadable.',
      );
    });

    it('calls finishTaskFile for each of the five non-pause terminal branches, with the right summary, and not for pause', async () => {
      const calls: { outcomeSummary: string }[] = [];
      const finishTaskFileSpy = async (
        _task: Task,
        _agentForState: unknown,
        _filePath: string,
        _fallbackState: unknown,
        outcomeSummary: string,
      ) => {
        calls.push({ outcomeSummary });
      };

      // complete_task success
      await executeTask(makeFileEligibleEntry({ title: 'A' }), {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        finishTaskFile: finishTaskFileSpy as any,
      });
      // stopped without completing
      await executeTask(makeFileEligibleEntry({ title: 'B' }), {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent([])),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        finishTaskFile: finishTaskFileSpy as any,
      });
      // generic catch-all (finishFailedRun)
      await executeTask(makeFileEligibleEntry({ title: 'C' }), {
        buildTaskAgent: fakeBuildTaskAgent(fakeThrowingAgent([])),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        finishTaskFile: finishTaskFileSpy as any,
      });
      // cancel
      const cancelEntry = makeFileEligibleEntry({ title: 'D' });
      await executeTask(cancelEntry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAbortingAgent(cancelEntry.id, 'cancel')),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        finishTaskFile: finishTaskFileSpy as any,
      });
      // take-over
      const takeOverEntry = makeFileEligibleEntry({ title: 'E' });
      await executeTask(takeOverEntry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAbortingAgent(takeOverEntry.id, 'take-over')),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        finishTaskFile: finishTaskFileSpy as any,
      });
      // pause — must NOT call finishTaskFile
      const pauseEntry = makeFileEligibleEntry({ title: 'F' });
      await executeTask(pauseEntry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAbortingAgent(pauseEntry.id, 'pause')),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        finishTaskFile: finishTaskFileSpy as any,
      });

      expect(calls).to.have.length(5);
      expect(calls[0]!.outcomeSummary).to.equal('Wrote the page.');
      expect(calls[1]!.outcomeSummary).to.match(/^Stopped without completing/);
      expect(calls[3]!.outcomeSummary).to.equal('Run cancelled by the user.');
      expect(calls[4]!.outcomeSummary).to.equal('Run taken over by the user.');
    });

    describe("next run's kickoff carries Handoff Notes forward (issue #368)", () => {
      // Stubs finishTaskFile the same way finishTaskFileSpy above does, but
      // actually persists a Task File (via the real writeTaskFile) instead
      // of just recording the call — the real finishTaskFile would attempt
      // a real generateHandoffNotes model call that's unreachable in tests
      // and degrades to an empty handoff (see "the real finishTaskFile
      // degrades gracefully" test below), so this is how a test gets a
      // known, non-empty Handoff Notes value onto disk.
      function stubbedFinishTaskFile(handoff: string) {
        return (async (
          task: Task,
          _agentForState: unknown,
          filePath: string,
          fallbackState: TaskState,
          outcomeSummary: string,
        ) => {
          await writeTaskFile(
            filePath,
            { ...fallbackState, outcome: outcomeSummary, handoff },
            { taskId: task.id, title: task.title },
          );
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        }) as any;
      }

      function rerunFileEligible(taskId: string): QueueEntryWithTask {
        store.patchTask(taskId, { status: 'ready' });
        store.enqueueTask(taskId);
        return store.dequeueNext()! as QueueEntryWithTask;
      }

      it("inlines the previous run's Handoff Notes with a read_task_notes nudge", async () => {
        const first = makeFileEligibleEntry();
        await executeTask(first, {
          buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
          finishTaskFile: stubbedFinishTaskFile(
            'The off-by-one fix in the comparator still needs to be applied.',
          ),
        });

        const second = rerunFileEligible(first.task.id);
        const capture: { input: unknown } = { input: null };
        await executeTask(second, {
          buildTaskAgent: fakeBuildTaskAgent(fakeCapturingAgent([], capture)),
        });

        const content = (capture.input as { messages: { content: string }[] }).messages[0]!.content;
        expect(content).to.include(
          'Handoff notes from the previous run — treat this as something you need to act on ' +
            'or verify, not just background:',
        );
        expect(content).to.include(
          '"The off-by-one fix in the comparator still needs to be applied."',
        );
        expect(content).to.include('read_task_notes()');
      });

      it('omits the Handoff Notes block when the Task File has none yet (regression)', async () => {
        const first = makeFileEligibleEntry();
        await executeTask(first, {
          buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
          finishTaskFile: stubbedFinishTaskFile(''),
        });

        const second = rerunFileEligible(first.task.id);
        const capture: { input: unknown } = { input: null };
        await executeTask(second, {
          buildTaskAgent: fakeBuildTaskAgent(fakeCapturingAgent([], capture)),
        });

        const content = (capture.input as { messages: { content: string }[] }).messages[0]!.content;
        expect(content).to.not.include('Handoff notes');
        expect(content).to.not.include('read_task_notes()');
      });
    });

    it('a finishTaskFile failure never changes the run outcome or fails the run', async () => {
      const entry = makeFileEligibleEntry();
      await executeTask(entry, {
        buildTaskAgent: fakeBuildTaskAgent(fakeAgent(COMPLETE_TASK_DONE_EVENTS)),
        finishTaskFile: async () => {
          throw new Error('simulated finishTaskFile failure');
        },
      });

      expect(store.getTask(entry.task.id)!.status).to.equal('done');
    });

    it('the real finishTaskFile degrades gracefully (Handoff Notes empty) when no model is reachable', async () => {
      const task = store.createTask({ title: 'T' });
      const filePath = join(workspaceDir, '.hashbrown', 'tasks', `20261021000000-${task.id}.md`);

      await finishTaskFile(
        task,
        {},
        filePath,
        { ...EMPTY_TASK_STATE, notes: [] },
        'It worked.',
        TEST_PROVIDER,
        TEST_MODEL,
      );

      const { state } = await loadTaskState(filePath);
      expect(state.outcome).to.equal('It worked.');
      expect(state.handoff).to.equal('');
    });
  });
});
