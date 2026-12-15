import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import {
  bootWorkspaceStore,
  getWorkspaceStore,
  TASK_TITLE_MAX_LENGTH,
} from '../../services/workspace-store.js';
import { bootTaskScheduler, getTaskScheduler } from '../../services/task-scheduler.js';
import { TrackerRegistry } from '../../services/tracker-registry.js';
import type { TrackerAdapter } from '../../services/tracker-adapter.js';
import type { CronRegistry } from '../../services/cron-registry.js';
import { makeCreateTasksTool } from './create-tasks.tool.js';
import { makeCompleteTaskTool } from './complete-task.tool.js';

function fakeAdapter(type: string, overrides: Partial<TrackerAdapter> = {}): TrackerAdapter {
  return {
    type,
    displayName: type,
    icon: '<svg></svg>',
    authSchema: [],
    canCreate: false,
    configured: true,
    resolveUrl: async () => {
      throw new Error('not implemented');
    },
    getItem: async () => {
      throw new Error('not implemented');
    },
    createItem: async () => {
      throw new Error('not implemented');
    },
    updateState: async () => {
      throw new Error('not implemented');
    },
    ...overrides,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function invokeConfig(workspaceId?: string): any {
  return {
    configurable: { thread_id: 'calling-thread', workspaceId },
    toolCallId: 'call-1',
  };
}

describe('agents/tools/create-tasks', () => {
  let dir: string;
  let workspaceId: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'create-tasks-tool-test-'));
    const db = openDatabase(join(dir, 'test.db'));
    bootWorkspaceStore(db);
    // No executor registered — wake()/tick() dequeues then stops, proving
    // the batch actually enqueued rather than just writing 'pending' rows.
    bootTaskScheduler();
    const workspace = getWorkspaceStore().createWorkspace({
      name: 'Test Workspace',
      location: '/tmp/test-workspace',
    });
    workspaceId = workspace.id;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('rejects when no workspace is active, without creating any task', async () => {
    const result = await makeCreateTasksTool().invoke(
      { tasks: [{ title: 'a' }] },
      invokeConfig(undefined),
    );
    expect(String(result)).to.include('no active workspace');
    expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
  });

  it('rejects an empty batch', async () => {
    const result = await makeCreateTasksTool().invoke({ tasks: [] }, invokeConfig(workspaceId));
    expect(String(result)).to.include('At least one task');
    expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
  });

  it('rejects a batch over the size cap, without creating any task', async () => {
    const tasks = Array.from({ length: 21 }, (_, i) => ({ title: `task ${i}` }));
    const result = await makeCreateTasksTool().invoke({ tasks }, invokeConfig(workspaceId));
    expect(String(result)).to.include('limit is 20');
    expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
  });

  it('rejects the whole batch when any single entry has no title', async () => {
    const result = await makeCreateTasksTool().invoke(
      { tasks: [{ title: 'good' }, { title: '' }] },
      invokeConfig(workspaceId),
    );
    expect(String(result)).to.include('Task 2');
    expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
  });

  it('rejects the whole batch when any single entry’s title is too long', async () => {
    const result = await makeCreateTasksTool().invoke(
      { tasks: [{ title: 'good' }, { title: 'x'.repeat(TASK_TITLE_MAX_LENGTH + 1) }] },
      invokeConfig(workspaceId),
    );
    expect(String(result)).to.include('Task 2');
    expect(String(result)).to.include('too long');
    expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
  });

  it('rejects when the workspace no longer exists', async () => {
    const result = await makeCreateTasksTool().invoke(
      { tasks: [{ title: 'a' }] },
      invokeConfig('does-not-exist'),
    );
    expect(String(result)).to.include('Workspace no longer exists');
    expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
  });

  it('creates every task ready/assigned to agent, maps plan steps, and wakes the scheduler once', async () => {
    const result = await makeCreateTasksTool().invoke(
      {
        tasks: [
          { title: 'first', description: 'do the thing', plan: ['write code', 'add tests'] },
          { title: 'second' },
        ],
      },
      invokeConfig(workspaceId),
    );

    const parsed = JSON.parse(String(result)) as { created: { id: string; title: string }[] };
    expect(parsed.created.map((t) => t.title)).to.deep.equal(['first', 'second']);

    const store = getWorkspaceStore();
    const [first, second] = parsed.created.map((c) => store.getTask(c.id)!);
    expect(first.assignedTo).to.equal('agent');
    expect(first.origin).to.equal('user');
    expect(first.triggerType).to.equal('chat');
    expect(first.plan).to.deep.equal([
      { step: 'write code', done: false },
      { step: 'add tests', done: false },
    ]);

    // wake() ran synchronously and (with no executor) dequeued the first
    // entry, proving the batch actually enqueued rather than sitting idle.
    expect(store.getTask(first.id)!.status).to.equal('running');
    expect(second.status).to.equal('ready');
  });

  it('links every task in the batch to the same resolved tracker item', async () => {
    const registry = new TrackerRegistry();
    registry.register(
      fakeAdapter('github', {
        resolveUrl: async (url) => ({
          id: 'owner/repo#42',
          url,
          title: 'Fix the bug',
          state: 'pending',
          trackerState: 'open',
          dueAt: null,
        }),
      }),
    );

    const result = await makeCreateTasksTool(undefined, registry).invoke(
      {
        trackerUrl: 'https://github.com/owner/repo/issues/42',
        tasks: [{ title: 'a' }, { title: 'b' }],
      },
      invokeConfig(workspaceId),
    );
    const parsed = JSON.parse(String(result)) as { created: { id: string }[] };

    const store = getWorkspaceStore();
    for (const { id } of parsed.created) {
      const task = store.getTask(id)!;
      expect(task.trackerType).to.equal('github');
      expect(task.trackerId).to.equal('owner/repo#42');
    }
  });

  it('rejects the whole batch when the tracker URL cannot be resolved', async () => {
    const registry = new TrackerRegistry();
    registry.register(
      fakeAdapter('github', {
        resolveUrl: async () => {
          throw new Error('404 Not Found');
        },
      }),
    );

    const result = await makeCreateTasksTool(undefined, registry).invoke(
      { trackerUrl: 'https://github.com/owner/repo/issues/999', tasks: [{ title: 'a' }] },
      invokeConfig(workspaceId),
    );
    expect(String(result)).to.include('Could not link tracker');
    expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
  });

  it('creates two independent batches when called twice in one turn (no idempotency guard)', async () => {
    const toolInstance = makeCreateTasksTool();
    await toolInstance.invoke({ tasks: [{ title: 'a' }] }, invokeConfig(workspaceId));
    await toolInstance.invoke({ tasks: [{ title: 'a' }] }, invokeConfig(workspaceId));

    expect(getWorkspaceStore().listTasks({}).length).to.equal(2);
  });

  describe('dependsOnIndexes', () => {
    it('leaves a dependent task pending (no queue row) while its dependency is not yet done', async () => {
      const result = await makeCreateTasksTool().invoke(
        {
          tasks: [{ title: 'first' }, { title: 'second', dependsOnIndexes: [0] }],
        },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { id: string; title: string }[] };
      const store = getWorkspaceStore();
      const second = store.getTask(parsed.created[1]!.id)!;

      expect(second.status).to.equal('pending');
      expect(store.listQueue().some((q) => q.taskId === second.id)).to.equal(false);
    });

    it('still creates a task with no dependsOnIndexes ready/enqueued as before (regression guard)', async () => {
      const result = await makeCreateTasksTool().invoke(
        { tasks: [{ title: 'only' }] },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      const store = getWorkspaceStore();
      const task = store.getTask(parsed.created[0]!.id)!;

      // wake() ran synchronously with no executor registered, so an
      // otherwise-eligible task gets dequeued straight to 'running'.
      expect(task.status).to.equal('running');
    });

    it('rejects the whole batch when an index forward-references a later task', async () => {
      const result = await makeCreateTasksTool().invoke(
        {
          tasks: [
            { title: 'first', dependsOnIndexes: [1] }, // forward reference
            { title: 'second' },
          ],
        },
        invokeConfig(workspaceId),
      );
      expect(String(result)).to.include('Failed to create tasks');
      expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
    });

    it('auto-readies the dependent once its dependency completes, via the scheduler wake', async () => {
      const store = getWorkspaceStore();
      const result = await makeCreateTasksTool().invoke(
        {
          tasks: [{ title: 'first' }, { title: 'second', dependsOnIndexes: [0] }],
        },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { id: string; title: string }[] };
      const first = store.getTask(parsed.created[0]!.id)!;
      const second = store.getTask(parsed.created[1]!.id)!;
      expect(first.status).to.equal('running'); // dequeued by the no-executor wake()
      expect(second.status).to.equal('pending');

      const runningEntry = store.listQueue().find((q) => q.taskId === first.id)!;
      store.completeQueueEntry(runningEntry.id, 'done');

      expect(store.getTask(second.id)!.status).to.equal('ready');
      expect(store.listQueue().some((q) => q.taskId === second.id)).to.equal(true);
    });
  });

  describe('trigger (scheduled tasks)', () => {
    // No sinon in this repo — a minimal hand-rolled fake exposing only the
    // one method the tool actually calls, matching cron-registry.test.ts's
    // own injected-fake convention.
    function fakeCronRegistry() {
      let resyncAllCalls = 0;
      return {
        get resyncAllCalls() {
          return resyncAllCalls;
        },
        resyncAll: () => {
          resyncAllCalls++;
        },
      } as unknown as CronRegistry & { resyncAllCalls: number };
    }

    it('sends a cron_repeat task onto its schedule, not the queue, and syncs the cron registry once', async () => {
      const cronRegistry = fakeCronRegistry();
      const result = await makeCreateTasksTool(undefined, undefined, cronRegistry).invoke(
        {
          tasks: [
            {
              title: 'nightly build check',
              trigger: { type: 'cron_repeat', expression: '0 9 * * *', timezone: 'UTC' },
            },
          ],
        },
        invokeConfig(workspaceId),
      );

      const parsed = JSON.parse(String(result)) as {
        created: {
          id: string;
          title: string;
          schedule?: { description: string; nextFireAt: string | null };
        }[];
      };
      const store = getWorkspaceStore();
      const task = store.getTask(parsed.created[0]!.id)!;
      expect(task.status).to.equal('scheduled');
      expect(task.triggerType).to.equal('cron_repeat');
      expect(store.listQueue().some((q) => q.taskId === task.id)).to.equal(false);
      expect(parsed.created[0]!.schedule).to.not.equal(undefined);
      expect(parsed.created[0]!.schedule!.nextFireAt).to.be.a('string');
      expect(cronRegistry.resyncAllCalls).to.equal(1);
    });

    it("includes a Lapsed Fire warning on the created task's entry when today's schedule has one", async () => {
      const NOW = new Date('2026-09-26T12:00:00.000Z'); // noon UTC — 09:00 already passed
      const cronRegistry = fakeCronRegistry();
      const result = await makeCreateTasksTool(
        undefined,
        undefined,
        cronRegistry,
        undefined,
        NOW,
      ).invoke(
        {
          tasks: [
            {
              title: 'morning briefing',
              trigger: { type: 'cron_repeat', expression: '0 9 * * *', timezone: 'UTC' },
            },
          ],
        },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { warning?: string }[] };
      expect(parsed.created[0]!.warning).to.match(/09:00/);
    });

    it('omits the warning key when there is nothing to warn about', async () => {
      const NOW = new Date('2026-09-26T12:00:00.000Z'); // noon UTC — 18:00 is still ahead
      const cronRegistry = fakeCronRegistry();
      const result = await makeCreateTasksTool(
        undefined,
        undefined,
        cronRegistry,
        undefined,
        NOW,
      ).invoke(
        {
          tasks: [
            {
              title: 'evening briefing',
              trigger: { type: 'cron_repeat', expression: '0 18 * * *', timezone: 'UTC' },
            },
          ],
        },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: Record<string, unknown>[] };
      expect('warning' in parsed.created[0]!).to.equal(false);
    });

    it('sends a cron_once task onto its schedule with a future fireAt', async () => {
      const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const result = await makeCreateTasksTool(undefined, undefined, fakeCronRegistry()).invoke(
        { tasks: [{ title: 'send update', trigger: { type: 'cron_once', fireAt: future } }] },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      const task = getWorkspaceStore().getTask(parsed.created[0]!.id)!;
      expect(task.status).to.equal('scheduled');
      expect(task.triggerType).to.equal('cron_once');
    });

    it('rejects the whole batch when a trigger is invalid, and never syncs the cron registry', async () => {
      const cronRegistry = fakeCronRegistry();
      const result = await makeCreateTasksTool(undefined, undefined, cronRegistry).invoke(
        {
          tasks: [
            { title: 'good' },
            { title: 'bad schedule', trigger: { type: 'cron_repeat', expression: 'not a cron' } },
          ],
        },
        invokeConfig(workspaceId),
      );

      expect(String(result)).to.include('Task 2');
      expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
      expect(cronRegistry.resyncAllCalls).to.equal(0);
    });

    it('rejects a cron_once trigger whose fireAt has already passed', async () => {
      const result = await makeCreateTasksTool().invoke(
        {
          tasks: [
            {
              title: 'too late',
              trigger: { type: 'cron_once', fireAt: '2020-01-01T00:00:00.000Z' },
            },
          ],
        },
        invokeConfig(workspaceId),
      );
      expect(String(result)).to.include('Task 1');
      expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
    });

    it('does not sync the cron registry when no task in the batch has a trigger', async () => {
      const cronRegistry = fakeCronRegistry();
      await makeCreateTasksTool(undefined, undefined, cronRegistry).invoke(
        { tasks: [{ title: 'plain' }] },
        invokeConfig(workspaceId),
      );
      expect(cronRegistry.resyncAllCalls).to.equal(0);
    });

    it('leaves a cron-triggered task with dependsOnIndexes pending (unscheduled) until its dependency resolves', async () => {
      const result = await makeCreateTasksTool(undefined, undefined, fakeCronRegistry()).invoke(
        {
          tasks: [
            { title: 'first' },
            {
              title: 'nightly, gated on first',
              dependsOnIndexes: [0],
              trigger: { type: 'cron_repeat', expression: '0 9 * * *' },
            },
          ],
        },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      const store = getWorkspaceStore();
      const second = store.getTask(parsed.created[1]!.id)!;
      expect(second.status).to.equal('pending');
      expect(store.listQueue().some((q) => q.taskId === second.id)).to.equal(false);
    });
  });

  describe('scheduled task deduplication (Issue #365)', () => {
    function fakeCronRegistry() {
      return { resyncAll: () => {} } as unknown as CronRegistry;
    }

    it('reuses an existing cron_once task instead of creating a second one for the same slot', async () => {
      const fireAtFirst = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const fireAtSecond = new Date(Date.now() + 60 * 60 * 1000 + 60 * 1000).toISOString();

      const firstResult = await makeCreateTasksTool(
        undefined,
        undefined,
        fakeCronRegistry(),
      ).invoke(
        {
          tasks: [
            {
              title: 'One-off Scheduler trigger test',
              trigger: { type: 'cron_once', fireAt: fireAtFirst },
            },
          ],
        },
        invokeConfig(workspaceId),
      );
      const firstParsed = JSON.parse(String(firstResult)) as { created: { id: string }[] };

      const secondResult = await makeCreateTasksTool(
        undefined,
        undefined,
        fakeCronRegistry(),
      ).invoke(
        {
          tasks: [
            {
              title: 'One-off Scheduler trigger test',
              trigger: { type: 'cron_once', fireAt: fireAtSecond },
            },
          ],
        },
        invokeConfig(workspaceId),
      );
      const secondParsed = JSON.parse(String(secondResult)) as {
        created: { id: string; reused?: boolean }[];
      };

      expect(secondParsed.created[0]!.reused).to.equal(true);
      expect(secondParsed.created[0]!.id).to.equal(firstParsed.created[0]!.id);
      expect(getWorkspaceStore().listTasks({}).length).to.equal(1);
    });

    it('reuses a duplicate entry within the same batch call', async () => {
      const fireAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const result = await makeCreateTasksTool(undefined, undefined, fakeCronRegistry()).invoke(
        {
          tasks: [
            {
              title: 'One-off Scheduler trigger test',
              trigger: { type: 'cron_once', fireAt },
            },
            {
              title: 'One-off Scheduler trigger test',
              trigger: { type: 'cron_once', fireAt },
            },
          ],
        },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { id: string; reused?: boolean }[] };

      expect(parsed.created[0]!.reused).to.not.equal(true);
      expect(parsed.created[1]!.reused).to.equal(true);
      expect(parsed.created[1]!.id).to.equal(parsed.created[0]!.id);
      expect(getWorkspaceStore().listTasks({}).length).to.equal(1);
    });
  });

  describe('asCohort', () => {
    function scheduledCronTask(store: ReturnType<typeof getWorkspaceStore>) {
      const task = store.createTask({
        workspaceId,
        title: 'orchestrator',
        triggerType: 'cron_repeat',
        triggerConfig: {
          expression: '0 0 * * *',
          timezone: 'UTC',
          enabled: true,
          maxIterations: null,
          stopAfter: null,
          maxConsecutiveFailures: 3,
          enabledAt: '2026-01-01T00:00:00.000Z',
          lastFiredAt: null,
          consecutiveFailures: 0,
          pausedReason: null,
        },
      });
      return store.patchTask(task.id, { status: 'scheduled' })!;
    }

    it('rejects asCohort with no calling task context, and creates nothing', async () => {
      const result = await makeCreateTasksTool().invoke(
        { asCohort: true, tasks: [{ title: 'a' }, { title: 'b' }] },
        invokeConfig(workspaceId),
      );
      expect(String(result)).to.include('no active task context');
      expect(getWorkspaceStore().listTasks({}).length).to.equal(0);
    });

    it('rejects asCohort from a non-cron calling task, and creates nothing', async () => {
      const store = getWorkspaceStore();
      const caller = store.createTask({ workspaceId, title: 'plain task' });
      const result = await makeCreateTasksTool(undefined, undefined, undefined, caller.id).invoke(
        { asCohort: true, tasks: [{ title: 'a' }, { title: 'b' }] },
        invokeConfig(workspaceId),
      );
      expect(String(result)).to.include('cron_once or cron_repeat');
      expect(store.listTasks({}).length).to.equal(1); // only the caller itself
    });

    it('rejects asCohort from a task that is itself a cohort member, and creates nothing', async () => {
      const store = getWorkspaceStore();
      const holder = scheduledCronTask(store);
      // The child must itself be a cron task to get past the earlier
      // triggerType check and actually exercise the cohortOf rejection.
      const [child] = store.createTasks([
        {
          title: 'child',
          triggerType: 'cron_repeat',
          triggerConfig: {
            expression: '0 0 * * *',
            timezone: 'UTC',
            enabled: true,
            maxIterations: null,
            stopAfter: null,
            maxConsecutiveFailures: 3,
            enabledAt: '2026-01-01T00:00:00.000Z',
            lastFiredAt: null,
            consecutiveFailures: 0,
            pausedReason: null,
          },
          cohortOf: holder.id,
        },
      ]);
      const result = await makeCreateTasksTool(undefined, undefined, undefined, child!.id).invoke(
        { asCohort: true, tasks: [{ title: 'a' }, { title: 'b' }] },
        invokeConfig(workspaceId),
      );
      expect(String(result)).to.include('cannot hold its own');
      expect(store.listTasks({}).length).to.equal(2); // holder + child only
    });

    it('rejects a second asCohort call in the same run, and creates nothing new', async () => {
      const store = getWorkspaceStore();
      const holder = scheduledCronTask(store);
      store.openCohort(holder.id, 2);
      const result = await makeCreateTasksTool(undefined, undefined, undefined, holder.id).invoke(
        { asCohort: true, tasks: [{ title: 'a' }, { title: 'b' }] },
        invokeConfig(workspaceId),
      );
      expect(String(result)).to.include('already holds an open cohort');
      expect(store.listTasks({}).length).to.equal(1); // only the holder itself
    });

    it('tags every created child with cohortOf and opens a cohort sized to the batch', async () => {
      const store = getWorkspaceStore();
      const holder = scheduledCronTask(store);
      const result = await makeCreateTasksTool(undefined, undefined, undefined, holder.id).invoke(
        { asCohort: true, tasks: [{ title: 'a' }, { title: 'b' }, { title: 'c' }] },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      expect(parsed.created).to.have.length(3);
      for (const { id } of parsed.created) {
        expect(store.getTask(id)!.cohortOf).to.equal(holder.id);
      }
      const cohort = store.getOpenCohort(holder.id);
      expect(cohort?.totalCount).to.equal(3);
      expect(cohort?.settledCount).to.equal(0);
    });

    it('does not open a cohort or tag children when asCohort is omitted', async () => {
      const store = getWorkspaceStore();
      const holder = scheduledCronTask(store);
      const result = await makeCreateTasksTool(undefined, undefined, undefined, holder.id).invoke(
        { tasks: [{ title: 'a' }] },
        invokeConfig(workspaceId),
      );
      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      expect(store.getTask(parsed.created[0]!.id)!.cohortOf).to.equal(null);
      expect(store.getOpenCohort(holder.id)).to.equal(null);
    });
  });

  // docs/superpowers/specs/2026-12-14-user-assigned-tasks-design.md
  describe('assignee: user', () => {
    const invoke = (input: unknown) =>
      makeCreateTasksTool().invoke(input as never, invokeConfig(workspaceId));

    it('creates a to-do assigned to the user that is pending and never queued [unit]', async () => {
      const result = await invoke({
        tasks: [{ title: 'Upgrade pve-01', description: '14 updates pending', assignee: 'user' }],
      });

      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      const store = getWorkspaceStore();
      const task = store.getTask(parsed.created[0]!.id)!;
      expect(task.assignedTo).to.equal('user');
      expect(task.status).to.equal('pending');
      expect(store.listQueue().some((e) => e.taskId === task.id)).to.equal(false);
    });

    it('only enqueues the agent task in a mixed batch [unit]', async () => {
      const result = await invoke({
        tasks: [{ title: 'Upgrade pve-01', assignee: 'user' }, { title: 'Summarise log' }],
      });

      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      const store = getWorkspaceStore();
      expect(store.getTask(parsed.created[0]!.id)!.status).to.equal('pending');
      expect(store.getTask(parsed.created[1]!.id)!.assignedTo).to.equal('agent');
      expect(store.getTask(parsed.created[1]!.id)!.status).to.not.equal('pending');
    });

    it('treats an omitted assignee as the agent [unit]', async () => {
      const result = await invoke({ tasks: [{ title: 'plain' }] });
      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      expect(getWorkspaceStore().getTask(parsed.created[0]!.id)!.assignedTo).to.equal('agent');
    });

    it('reports a second identical to-do as reused instead of creating it [unit]', async () => {
      await invoke({ tasks: [{ title: 'Upgrade pve-01', assignee: 'user' }] });
      const result = await invoke({ tasks: [{ title: 'Upgrade pve-01', assignee: 'user' }] });

      const parsed = JSON.parse(String(result)) as { created: { reused?: boolean }[] };
      expect(parsed.created[0]!.reused).to.equal(true);
      expect(getWorkspaceStore().listTasks({ workspaceId })).to.have.length(1);
    });

    it('rejects a user task that carries a trigger, creating nothing [unit]', async () => {
      const result = await invoke({
        tasks: [
          { title: 'other' },
          {
            title: 'Upgrade pve-01',
            assignee: 'user',
            trigger: { type: 'cron_repeat', expression: '0 9 * * *' },
          },
        ],
      });

      expect(String(result)).to.match(/cannot have a trigger/);
      expect(getWorkspaceStore().listTasks({ workspaceId })).to.have.length(0);
    });

    it('rejects a user task with dependsOnIndexes, creating nothing [unit]', async () => {
      const result = await invoke({
        tasks: [{ title: 'check' }, { title: 'Upgrade', assignee: 'user', dependsOnIndexes: [0] }],
      });

      expect(String(result)).to.match(/cannot have dependsOnIndexes/);
      expect(getWorkspaceStore().listTasks({ workspaceId })).to.have.length(0);
    });

    it('rejects a task that depends on a user task, creating nothing [unit]', async () => {
      const result = await invoke({
        tasks: [
          { title: 'Upgrade', assignee: 'user' },
          { title: 'Verify', dependsOnIndexes: [0] },
        ],
      });

      expect(String(result)).to.match(/assigned to the user/);
      expect(getWorkspaceStore().listTasks({ workspaceId })).to.have.length(0);
    });

    it('rejects a user task combined with asCohort, creating nothing [unit]', async () => {
      const result = await invoke({
        asCohort: true,
        tasks: [{ title: 'Upgrade', assignee: 'user' }],
      });

      expect(String(result)).to.match(/asCohort/);
      expect(getWorkspaceStore().listTasks({ workspaceId })).to.have.length(0);
    });

    it('leaves a user task open: the scheduler never picks it up [unit]', async () => {
      const result = await invoke({ tasks: [{ title: 'Upgrade pve-01', assignee: 'user' }] });
      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };

      getTaskScheduler().wake();

      expect(getWorkspaceStore().getTask(parsed.created[0]!.id)!.status).to.equal('pending');
    });

    it('gives the agent no way to close a user task: complete_task takes no task id [unit]', async () => {
      const result = await invoke({ tasks: [{ title: 'Upgrade pve-01', assignee: 'user' }] });
      const parsed = JSON.parse(String(result)) as { created: { id: string }[] };
      const userTaskId = parsed.created[0]!.id;

      const complete = makeCompleteTaskTool('some-other-run-task');
      await complete.invoke({ outcome: 'done', summary: 'finished' });

      expect(Object.keys((complete.schema as { shape: object }).shape)).to.not.include('taskId');
      expect(getWorkspaceStore().getTask(userTaskId)!.status).to.equal('pending');
    });
  });
});
