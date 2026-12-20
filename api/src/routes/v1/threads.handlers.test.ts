import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, before, after, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import Database from 'better-sqlite3';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { emptyCheckpoint } from '@langchain/langgraph-checkpoint';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage } from '@langchain/core/messages';
import { ThreadStore, type ThreadMessageRecord } from '../../services/thread-store.js';
import { WakeupStore } from '../../services/wakeup-store.js';
import { ToolSettingsStore } from '../../services/tool-settings-store.js';
import type { CatalogEntry } from '../../agents/tool-catalog.js';
import { bootObservability } from '../../services/observability.js';
import { runAfterAgentPipeline } from '../../agents/after-agent.js';
import { getEvalExportHandler, postEvalExportHandler } from './threads.handlers.js';
import { SuiteSchema } from '@tkottke90/evaluations';
import { parse as parseYaml } from 'yaml';
import {
  toClientMessage,
  listThreadsHandler,
  getThreadHandler,
  renameThreadHandler,
  archiveThreadHandler,
  unarchiveThreadHandler,
  deleteThreadHandler,
  forkThreadHandler,
  getAfterAgentStatusHandler,
  getThreadToolsHandler,
  putThreadToolsHandler,
  deleteThreadToolsHandler,
  pendingWakeupHandler,
  setWikiOrientationHandler,
  clearWikiOrientationHandler,
} from './threads.handlers.js';

// Minimal fake satisfying the .withStructuredOutput().withRetry().invoke()
// chain runAfterAgentPipeline's invokeStructured() calls — same pattern as
// after-agent.test.ts's fakeStructuredLlm, duplicated here since this file
// only needs it for one test (driving a real status transition).
function fakeStructuredLlm(responses: Record<string, unknown>): BaseChatModel {
  return {
    withStructuredOutput() {
      return {
        withRetry() {
          return {
            async invoke(_prompt: string, opts: { runName: string }) {
              const response = responses[opts.runName];
              if (response === undefined) {
                throw new Error(`fakeStructuredLlm: no response configured for "${opts.runName}"`);
              }
              return response;
            },
          };
        },
      };
    },
  } as unknown as BaseChatModel;
}

// A stub satisfying only the SqliteSaver methods threads.handlers.ts actually
// calls (deleteThread) — used for tests that never reach the fork path,
// where a real checkpointer isn't needed.
function stubCheckpointer() {
  const deletedThreadIds: string[] = [];
  return {
    deletedThreadIds,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    deleteThread: async (threadId: string) => {
      deletedThreadIds.push(threadId);
    },
  };
}

function makeStore(): { store: ThreadStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'threads-handlers-test-'));
  const db = openDatabase(join(dir, 'test.db'));
  const store = new ThreadStore(db);
  return { store, dir };
}

const TOOLS_TEST_CATALOG: CatalogEntry[] = [
  {
    toolId: 'web_fetch',
    name: 'Web Fetch',
    description: 'd',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'shell_exec',
    name: 'Shell Exec',
    description: 'd',
    category: 'built-in',
    alwaysOn: false,
  },
  {
    toolId: 'wiki_search',
    name: 'Wiki Search',
    description: 'd',
    category: 'wiki',
    alwaysOn: true,
  },
];

// Per-thread tool endpoints need both stores sharing one db connection —
// unlike makeStore() above, which only ever needed ThreadStore.
function makeToolsStores(): {
  store: ThreadStore;
  toolSettingsStore: ToolSettingsStore;
  dir: string;
} {
  const dir = mkdtempSync(join(tmpdir(), 'threads-handlers-tools-test-'));
  const db = openDatabase(join(dir, 'test.db'));
  const store = new ThreadStore(db);
  const toolSettingsStore = new ToolSettingsStore(db);
  toolSettingsStore.seedCatalogDefaults(TOOLS_TEST_CATALOG);
  return { store, toolSettingsStore, dir };
}

describe('routes/v1/threads.handlers', () => {
  describe('toClientMessage', () => {
    // Only the fields a test cares about are overridden; everything else is a
    // neutral default so each test states exactly what it is checking.
    function record(overrides: Partial<ThreadMessageRecord> = {}): ThreadMessageRecord {
      return {
        id: 'm1',
        threadId: 't1',
        seq: 1,
        kind: 'assistant',
        status: null,
        retryOf: null,
        checkpointId: null,
        payload: { content: 'hi' },
        provider: null,
        model: null,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
        ...overrides,
      };
    }

    it(`includes provider and model when the row has them, so a reader can attribute a reply to a model [unit]`, () => {
      const out = toClientMessage(record({ provider: 'lemonade', model: 'glm-4.7-flash' }));
      expect(out.provider).to.equal('lemonade');
      expect(out.model).to.equal('glm-4.7-flash');
    });

    it(`omits provider and model when null, so absent means unknown rather than a null claim [unit]`, () => {
      const out = toClientMessage(record());
      expect(out).to.not.have.property('provider');
      expect(out).to.not.have.property('model');
    });

    it(`includes retryOf on a retry row so the replacement can be linked to the failed attempt [unit]`, () => {
      const out = toClientMessage(record({ retryOf: 'failed-1' }));
      expect(out.retryOf).to.equal('failed-1');
    });

    it(`omits retryOf when the row is not a retry [unit]`, () => {
      expect(toClientMessage(record())).to.not.have.property('retryOf');
    });

    it(`lets the column win over a payload key of the same name [unit]`, () => {
      const out = toClientMessage(
        record({ model: 'column-model', payload: { content: 'x', model: 'payload-model' } }),
      );
      expect(out.model).to.equal('column-model');
    });

    it(`keeps status and superseded behaviour unchanged [unit]`, () => {
      const out = toClientMessage(record({ status: 'error', superseded: true }));
      expect(out.status).to.equal('error');
      expect(out.superseded).to.equal(true);
      expect(out.id).to.equal('m1');
      expect(out.seq).to.equal(1);
    });
  });

  describe('listThreadsHandler', () => {
    let store: ThreadStore;
    let dir: string;
    let obsDir: string;

    before(() => {
      ({ store, dir } = makeStore());
      obsDir = mkdtempSync(join(tmpdir(), 'threads-handlers-obs-test-'));
      bootObservability(openDatabase(join(obsDir, 'obs.db')));
    });
    after(() => {
      store.close();
      rmSync(dir, { recursive: true });
      rmSync(obsDir, { recursive: true });
    });

    it('returns an empty array when there are no threads', () => {
      expect(listThreadsHandler(store)).to.deep.equal([]);
    });

    it('returns thread summaries once threads exist, enriched with idle afterAgentState and links', () => {
      store.upsertThreadOnFirstMessage('t1', 'Hello');
      const list = listThreadsHandler(store);
      expect(list).to.have.lengthOf(1);
      expect(list[0]!.id).to.equal('t1');
      expect(list[0]!.afterAgentState).to.deep.equal({ status: 'idle' });
      expect(list[0]!.links).to.deep.equal({
        self: '/api/v1/threads/t1',
        afterAgentStatus: '/api/v1/threads/t1/after-agent-status',
      });
    });

    it('reflects a done/no-op afterAgentState once a real pipeline run finishes', async () => {
      store.upsertThreadOnFirstMessage('t2', 'Second thread');
      const llm = fakeStructuredLlm({
        'after-agent:summarize': { summary: 'nothing notable' },
        'after-agent:classify': { shouldWrite: false, reason: 'small talk' },
      });

      await runAfterAgentPipeline({
        threadId: 't2',
        messages: [new HumanMessage('thanks!')],
        llm,
      });

      const list = listThreadsHandler(store);
      const t2 = list.find((t) => t.id === 't2');
      expect(t2?.afterAgentState.status).to.equal('done');
      expect((t2?.afterAgentState as { outcome?: string }).outcome).to.equal('no-op');
    });

    it('returns only threads of the requested type when a filter is passed [unit]', () => {
      store.upsertThreadOnFirstMessage('wiki-1', 'Wiki thread', 'wiki');
      const list = listThreadsHandler(store, { type: 'wiki' });
      expect(list.map((t) => t.id)).to.deep.equal(['wiki-1']);
    });

    it('returns every thread type when no filter is passed [unit]', () => {
      store.upsertThreadOnFirstMessage('task-1', 'Task thread', 'task');
      const list = listThreadsHandler(store);
      const types = new Set(list.map((t) => t.type));
      expect(types.size).to.be.greaterThan(1);
      expect(types.has('task')).to.equal(true);
    });

    it('reports activeTurn from the injected check, so a client loading the list mid-turn shows it busy [unit]', () => {
      store.upsertThreadOnFirstMessage('t-busy', 'Busy');
      store.upsertThreadOnFirstMessage('t-idle', 'Idle');

      const list = listThreadsHandler(store, undefined, { isTurnActive: (id) => id === 't-busy' });

      expect(list.find((t) => t.id === 't-busy')?.activeTurn).to.equal(true);
      expect(list.find((t) => t.id === 't-idle')?.activeTurn).to.equal(false);
    });

    it('reports activeTurn false for every row when no check is injected [unit]', () => {
      store.upsertThreadOnFirstMessage('t-default', 'Default');
      const list = listThreadsHandler(store);
      expect(list.find((t) => t.id === 't-default')?.activeTurn).to.equal(false);
    });
  });

  describe('getThreadHandler', () => {
    let store: ThreadStore;
    let dir: string;

    before(() => ({ store, dir } = makeStore()));
    after(() => {
      store.close();
      rmSync(dir, { recursive: true });
    });

    it('returns 404 for an unknown thread', () => {
      const result = getThreadHandler(store, 'no-such-thread');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });

    it('returns the hydrated thread on success', () => {
      store.upsertThreadOnFirstMessage('t1', 'Hello');
      store.insertMessage('t1', { id: 'm1', kind: 'user', payload: { content: 'hi' } });

      const result = getThreadHandler(store, 't1');
      expect(result.ok).to.equal(true);
      if (result.ok) {
        expect(result.data.title).to.equal('Hello');
        expect(result.data.messages).to.have.lengthOf(1);
      }
    });

    it('reports activeTurn from the injected check, so a client loading mid-turn shows the thread busy [unit]', () => {
      store.upsertThreadOnFirstMessage('t-busy', 'Busy');

      const busy = getThreadHandler(store, 't-busy', { isTurnActive: (id) => id === 't-busy' });
      const idle = getThreadHandler(store, 't-busy', { isTurnActive: () => false });

      expect(busy.ok && busy.data.activeTurn).to.equal(true);
      expect(idle.ok && idle.data.activeTurn).to.equal(false);
    });

    it('reports activeTurn false when no check is injected [unit]', () => {
      store.upsertThreadOnFirstMessage('t-default', 'Default');
      const result = getThreadHandler(store, 't-default');
      expect(result.ok && result.data.activeTurn).to.equal(false);
    });

    it('flattens each message to the client shape: id/kind/seq/status alongside payload fields, no nested payload', () => {
      store.upsertThreadOnFirstMessage('t2', 'Flatten test');
      store.insertMessage('t2', {
        id: 'm-assistant',
        kind: 'assistant',
        status: 'done',
        payload: { content: 'hello there', sentAt: '2026-07-18T00:00:00.000Z' },
      });

      const result = getThreadHandler(store, 't2');
      expect(result.ok).to.equal(true);
      if (!result.ok) return;

      const [msg] = result.data.messages;
      expect(msg).to.deep.equal({
        id: 'm-assistant',
        kind: 'assistant',
        seq: 1,
        status: 'done',
        content: 'hello there',
        sentAt: '2026-07-18T00:00:00.000Z',
      });
      expect(msg).to.not.have.property('payload');
    });

    it("includes which run of which task a run thread records, for the run view's header [unit]", () => {
      store.upsertThreadOnFirstMessage('run-thread', 'Audit — run #2', 'task');
      const taskRun = {
        taskId: 'task-1',
        taskTitle: 'Audit',
        taskDescription: 'Audit the quarterly expense report for anomalies.',
        workspaceId: null,
        runId: 'run-1',
        runNumber: 2,
        status: 'done',
        triggerSource: 'manual',
      };

      const result = getThreadHandler(store, 'run-thread', { taskRunFor: () => taskRun });

      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data.taskRun).to.deep.equal(taskRun);
    });

    it('never attaches run info to an ordinary chat thread [unit]', () => {
      store.upsertThreadOnFirstMessage('plain', 'Chat');
      let asked = false;
      const result = getThreadHandler(store, 'plain', {
        taskRunFor: () => {
          asked = true;
          return null;
        },
      });
      expect(asked).to.equal(false);
      if (result.ok) expect(result.data).to.not.have.property('taskRun');
    });
  });

  describe('renameThreadHandler', () => {
    let store: ThreadStore;
    let dir: string;

    before(() => ({ store, dir } = makeStore()));
    after(() => {
      store.close();
      rmSync(dir, { recursive: true });
    });

    it('returns 400 for an empty title', () => {
      store.upsertThreadOnFirstMessage('t1', 'Hello');
      const result = renameThreadHandler(store, 't1', '   ');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(400);
    });

    it('returns 404 for an unknown thread', () => {
      const result = renameThreadHandler(store, 'no-such-thread', 'New title');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });

    it('renames on success', () => {
      const result = renameThreadHandler(store, 't1', '  New title  ');
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data.title).to.equal('New title');
    });
  });

  describe('archiveThreadHandler / unarchiveThreadHandler', () => {
    let store: ThreadStore;
    let dir: string;

    before(() => ({ store, dir } = makeStore()));
    after(() => {
      store.close();
      rmSync(dir, { recursive: true });
    });

    it('returns 404 archiving an unknown thread', () => {
      const result = archiveThreadHandler(store, 'no-such-thread');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });

    it('archives on success', () => {
      store.upsertThreadOnFirstMessage('t1', 'Hello');
      const result = archiveThreadHandler(store, 't1');
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data.archivedAt).to.not.equal(null);
    });

    it('returns 404 unarchiving an unknown thread', () => {
      const result = unarchiveThreadHandler(store, 'no-such-thread');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });

    it('unarchives on success', () => {
      const result = unarchiveThreadHandler(store, 't1');
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data.archivedAt).to.equal(null);
    });
  });

  // A stub satisfying only the WikiRegistry methods these handlers actually
  // call (list) — same rationale as stubCheckpointer above.
  function stubRegistry(entries: { id: string; domain: string }[]) {
    return {
      list: () => entries.map((e) => ({ ...e, path: e.id, tags: [], status: 'active' as const })),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
  }

  describe('setWikiOrientationHandler / clearWikiOrientationHandler', () => {
    let store: ThreadStore;
    let dir: string;

    before(() => ({ store, dir } = makeStore()));
    after(() => {
      store.close();
      rmSync(dir, { recursive: true });
    });

    it('creates the thread row and succeeds when called on a never-seen id', () => {
      // Composer-reachable before any message exists (Orient to wiki) —
      // ensureThreadExists means this no longer 404s.
      const registry = stubRegistry([{ id: 'user', domain: 'user preferences' }]);
      const result = setWikiOrientationHandler(store, registry, 'brand-new-thread', 'user');
      expect(result.ok).to.equal(true);
      expect(store.getThreadMeta('brand-new-thread')).to.not.equal(null);
    });

    it('returns 404 for an unknown wiki id', () => {
      store.upsertThreadOnFirstMessage('t1', 'Hello');
      const registry = stubRegistry([{ id: 'user', domain: 'user preferences' }]);
      const result = setWikiOrientationHandler(store, registry, 't1', 'no-such-wiki');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
      // Must not have persisted anything for an unknown wiki.
      expect(store.getThreadMeta('t1')!.activeWikiId).to.equal(null);
    });

    it('persists active_wiki_id and returns a set record on success', () => {
      const registry = stubRegistry([{ id: 'user', domain: 'user preferences and biography' }]);
      const result = setWikiOrientationHandler(store, registry, 't1', 'user');
      expect(result.ok).to.equal(true);
      if (result.ok) {
        expect(result.data.kind).to.equal('wiki_orientation');
        expect(result.data.payload).to.deep.equal({
          action: 'set',
          wikiId: 'user',
          wikiDescription: 'user preferences and biography',
        });
      }
      expect(store.getThreadMeta('t1')!.activeWikiId).to.equal('user');
    });

    it('creates the thread row and succeeds when called on a never-seen id', () => {
      const result = clearWikiOrientationHandler(store, 'another-brand-new-thread');
      expect(result.ok).to.equal(true);
      expect(store.getThreadMeta('another-brand-new-thread')).to.not.equal(null);
    });

    it('nulls active_wiki_id and returns a cleared record on success', () => {
      const result = clearWikiOrientationHandler(store, 't1');
      expect(result.ok).to.equal(true);
      if (result.ok) {
        expect(result.data.kind).to.equal('wiki_orientation');
        expect(result.data.payload).to.deep.equal({ action: 'cleared' });
      }
      expect(store.getThreadMeta('t1')!.activeWikiId).to.equal(null);
    });
  });

  describe('deleteThreadHandler', () => {
    let store: ThreadStore;
    let dir: string;

    before(() => ({ store, dir } = makeStore()));
    after(() => {
      store.close();
      rmSync(dir, { recursive: true });
    });

    it('returns 404 for an unknown thread', async () => {
      const checkpointer = stubCheckpointer();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await deleteThreadHandler(store, checkpointer as any, 'no-such-thread');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
      expect(checkpointer.deletedThreadIds).to.deep.equal([]);
    });

    it('deletes the thread row and calls checkpointer.deleteThread', async () => {
      store.upsertThreadOnFirstMessage('t1', 'Hello');
      const checkpointer = stubCheckpointer();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await deleteThreadHandler(store, checkpointer as any, 't1');
      expect(result.ok).to.equal(true);
      expect(store.getThreadMeta('t1')).to.equal(null);
      expect(checkpointer.deletedThreadIds).to.deep.equal(['t1']);
    });
  });

  describe('forkThreadHandler', () => {
    let store: ThreadStore;
    let dir: string;
    let checkpointer: SqliteSaver;
    let checkpointDb: Database.Database;

    before(() => {
      ({ store, dir } = makeStore());
      checkpointDb = new Database(join(dir, 'checkpoints.db'));
      checkpointer = new SqliteSaver(checkpointDb);
    });
    after(() => {
      store.close();
      checkpointDb.close();
      rmSync(dir, { recursive: true });
    });

    it('refuses to fork an automated run thread, which is a read-only record [unit]', async () => {
      store.upsertThreadOnFirstMessage('run-thread', 'Run #1', 'task');
      const result = await forkThreadHandler(store, checkpointer, 'run-thread', 1);
      expect(result).to.deep.include({ ok: false, status: 409 });
    });

    it('refuses to fork an archived thread, which is a read-only record [unit]', async () => {
      store.upsertThreadOnFirstMessage('archived-thread', 'Archived chat');
      store.archiveThread('archived-thread');
      const result = await forkThreadHandler(store, checkpointer, 'archived-thread', 1);
      expect(result).to.deep.include({ ok: false, status: 409 });
    });

    it('returns 400 for a non-positive atSeq', async () => {
      const result = await forkThreadHandler(store, checkpointer, 't1', 0);
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(400);
    });

    it('returns 404 for an unknown source thread', async () => {
      const result = await forkThreadHandler(store, checkpointer, 'no-such-thread', 1);
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });

    it('returns 400 when atSeq does not resolve to a completed turn', async () => {
      store.upsertThreadOnFirstMessage('t1', 'Hello');
      store.insertMessage('t1', { id: 'u1', kind: 'user', payload: { content: 'hi' } }); // seq 1, no completed assistant turn yet

      const result = await forkThreadHandler(store, checkpointer, 't1', 1);
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(400);
    });

    it('forks successfully: copies messages, sets lineage, checkpoint chain resolves', async () => {
      const checkpoint = emptyCheckpoint();
      const config = { configurable: { thread_id: 't1', checkpoint_ns: '' } };
      await checkpointer.put(config, checkpoint, { source: 'loop', step: 0, parents: {} });

      store.insertMessage('t1', {
        id: 'a1',
        kind: 'assistant',
        status: 'done',
        checkpointId: checkpoint.id,
        payload: { content: 'hi there' },
      }); // seq 2

      const result = await forkThreadHandler(store, checkpointer, 't1', 2);
      expect(result.ok).to.equal(true);
      if (!result.ok) return;

      expect(result.data.forkedFromThreadId).to.equal('t1');
      expect(result.data.forkedFromSeq).to.equal(2);
      expect(result.data.title).to.equal('Hello (fork)');
      expect(result.data.messages.map((m) => m.id)).to.deep.equal(['u1', 'a1']);

      // The checkpoint itself was actually copied, not just the message rows.
      const forkedTuple = await checkpointer.getTuple({
        configurable: { thread_id: result.data.id },
      });
      expect(forkedTuple).to.not.equal(undefined);
      expect(forkedTuple!.checkpoint.id).to.equal(checkpoint.id);
    });
  });

  describe('getAfterAgentStatusHandler', () => {
    let store: ThreadStore;
    let dir: string;

    before(() => ({ store, dir } = makeStore()));
    after(() => {
      store.close();
      rmSync(dir, { recursive: true });
    });

    it('returns 404 for an unknown thread', () => {
      const result = getAfterAgentStatusHandler(store, 'no-such-thread');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });

    it('returns idle for an existing thread with no AfterAgent activity', () => {
      store.upsertThreadOnFirstMessage('t1', 'Hello');
      const result = getAfterAgentStatusHandler(store, 't1');
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data).to.deep.equal({ status: 'idle' });
    });
  });

  describe('per-thread tool management (issue #171)', () => {
    let store: ThreadStore;
    let toolSettingsStore: ToolSettingsStore;
    let dir: string;

    beforeEach(() => {
      ({ store, toolSettingsStore, dir } = makeToolsStores());
      store.upsertThreadOnFirstMessage('t1', 'hi');
    });

    afterEach(() => {
      store.close();
      toolSettingsStore.close();
      rmSync(dir, { recursive: true, force: true });
    });

    describe('getThreadToolsHandler', () => {
      it('creates the thread row and succeeds when called on a never-seen id', () => {
        // The # Tool Menu and Edit Tools drawer are composer-reachable
        // before any message exists — ensureThreadExists means this no
        // longer 404s, and reflects live global defaults like any other
        // non-customized thread.
        const result = getThreadToolsHandler(store, toolSettingsStore, 'no-such-thread');
        expect(result.ok).to.equal(true);
        if (result.ok) expect(result.data.customized).to.equal(false);
        expect(store.getThreadMeta('no-such-thread')).to.not.equal(null);
      });

      it('a non-customized thread reflects live global defaults', () => {
        const result = getThreadToolsHandler(store, toolSettingsStore, 't1', {
          shell_exec: { defaultInclude: { chat: false } },
        });
        expect(result.ok).to.equal(true);
        if (result.ok) {
          expect(result.data.customized).to.equal(false);
          const byId = new Map(result.data.tools.map((t) => [t.toolId, t]));
          expect(byId.get('web_fetch')!.selected).to.equal(true);
          expect(byId.get('shell_exec')!.selected).to.equal(false);
          expect(byId.get('wiki_search')!.selected).to.equal(true);
        }
      });
    });

    describe('putThreadToolsHandler', () => {
      it('400s if a toolId is not currently globally enabled', () => {
        const result = putThreadToolsHandler(
          store,
          toolSettingsStore,
          't1',
          { toolIds: ['shell_exec'] },
          { shell_exec: { enabled: false } },
        );
        expect(result.ok).to.equal(false);
        if (!result.ok) expect(result.status).to.equal(400);
      });

      it('400s on a malformed body', () => {
        const result = putThreadToolsHandler(store, toolSettingsStore, 't1', { toolIds: 'nope' });
        expect(result.ok).to.equal(false);
        if (!result.ok) expect(result.status).to.equal(400);
      });

      it('creates the thread row and succeeds when called on a never-seen id', () => {
        const result = putThreadToolsHandler(store, toolSettingsStore, 'no-such-thread', {
          toolIds: [],
        });
        expect(result.ok).to.equal(true);
        expect(store.getThreadMeta('no-such-thread')).to.not.equal(null);
      });

      it('persists the exact submitted set and marks the thread customized', () => {
        const result = putThreadToolsHandler(store, toolSettingsStore, 't1', {
          toolIds: ['web_fetch'],
        });
        expect(result.ok).to.equal(true);
        if (result.ok) {
          expect(result.data.customized).to.equal(true);
          const byId = new Map(result.data.tools.map((t) => [t.toolId, t]));
          expect(byId.get('web_fetch')!.selected).to.equal(true);
          expect(byId.get('shell_exec')!.selected).to.equal(false);
        }
        expect(store.getThreadMeta('t1')!.toolsCustomizedAt).to.not.equal(null);
      });

      it('a wiki tool shows selected even when omitted from the submitted set', () => {
        const result = putThreadToolsHandler(store, toolSettingsStore, 't1', { toolIds: [] });
        expect(result.ok).to.equal(true);
        if (result.ok) {
          const byId = new Map(result.data.tools.map((t) => [t.toolId, t]));
          expect(byId.get('wiki_search')!.selected).to.equal(true);
        }
      });
    });

    describe('deleteThreadToolsHandler', () => {
      it('creates the thread row and succeeds when called on a never-seen id', () => {
        const result = deleteThreadToolsHandler(store, toolSettingsStore, 'no-such-thread');
        expect(result.ok).to.equal(true);
        expect(store.getThreadMeta('no-such-thread')).to.not.equal(null);
      });

      it('reverts a customized thread to tracking live global defaults', () => {
        putThreadToolsHandler(store, toolSettingsStore, 't1', { toolIds: ['web_fetch'] });
        const result = deleteThreadToolsHandler(store, toolSettingsStore, 't1');
        expect(result.ok).to.equal(true);
        if (result.ok) expect(result.data.customized).to.equal(false);
        expect(store.getThreadMeta('t1')!.toolsCustomizedAt).to.equal(null);
      });
    });
  });
});

describe('routes/v1/threads.handlers — pendingWakeupHandler', () => {
  let dir: string;
  let threads: ThreadStore;
  let wakeups: WakeupStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wakeup-handler-test-'));
    const db = openDatabase(join(dir, 'test.db'));
    threads = new ThreadStore(db);
    wakeups = new WakeupStore(db, threads);
    threads.upsertThreadOnFirstMessage('t1', 'deploy', 'chat');
    threads.upsertThreadOnFirstMessage('t2', 'other', 'chat');
  });

  afterEach(() => {
    threads.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const schedule = (threadId = 't1') =>
    wakeups.schedule({
      threadId,
      note: 'check',
      fireAt: new Date(Date.now() + 60_000),
      chainDepth: 1,
    });

  it('accepts a pending wake-up that belongs to the thread [unit]', () => {
    const wakeup = schedule();
    const result = pendingWakeupHandler(wakeups, 't1', wakeup.id);
    expect(result).to.deep.equal({ ok: true, data: wakeup });
  });

  it('404s an unknown wake-up [unit]', () => {
    const result = pendingWakeupHandler(wakeups, 't1', 'nope');
    expect(result).to.include({ ok: false, status: 404 });
  });

  it("404s another thread's wake-up, so one thread's card cannot act on another's [unit]", () => {
    const wakeup = schedule('t2');
    const result = pendingWakeupHandler(wakeups, 't1', wakeup.id);
    expect(result).to.include({ ok: false, status: 404 });
  });

  it('409s a wake-up that already fired or was cancelled [unit]', () => {
    const wakeup = schedule();
    wakeups.markFired(wakeup.id, 'timer');
    const result = pendingWakeupHandler(wakeups, 't1', wakeup.id);
    expect(result).to.include({ ok: false, status: 409 });
  });

  describe('Eval Export handlers', () => {
    let store: ThreadStore;
    let dir: string;
    const SECRET = 'ghp_' + 'z'.repeat(36);

    beforeEach(() => {
      ({ store, dir } = makeStore());
      store.upsertThreadOnFirstMessage('t-exp', 'Export me');
      store.insertMessage('t-exp', {
        id: 'u1',
        kind: 'user',
        payload: { content: `deploy using ${SECRET}`, sentAt: 'x' },
      });
      store.insertMessage('t-exp', {
        id: 'tc1',
        kind: 'tool_call',
        status: 'done',
        payload: { toolName: 'shell_exec', inputs: { cmd: 'ls' }, outputs: { out: 'a.txt' } },
      });
      store.insertMessage('t-exp', {
        id: 'a1',
        kind: 'assistant',
        status: 'done',
        payload: { content: 'listed files', sentAt: 'x' },
      });
      store.insertMessage('t-exp', {
        id: 'a2',
        kind: 'assistant',
        status: 'error',
        payload: { content: '', sentAt: 'x' },
      });
    });
    afterEach(() => {
      store.close();
      rmSync(dir, { recursive: true });
    });

    const body = (over: Record<string, unknown> = {}) => ({
      seq: 3,
      type: 'tool-sequence',
      id: 'thread-t-exp-3',
      name: 'Lists files',
      purpose: 'Agent should list files',
      tool: 'shell_exec',
      ...over,
    });

    it('returns 404 for an unknown thread [unit]', () => {
      expect(getEvalExportHandler(store, 'nope', 3)).to.include({ ok: false, status: 404 });
    });

    it('returns 400 for a non-positive seq [unit]', () => {
      expect(getEvalExportHandler(store, 't-exp', 0)).to.include({ ok: false, status: 400 });
    });

    it('returns 422 when the seq is not an assistant message [unit]', () => {
      expect(getEvalExportHandler(store, 't-exp', 1)).to.include({ ok: false, status: 422 });
    });

    it('returns 422 when the assistant message did not finish [unit]', () => {
      expect(getEvalExportHandler(store, 't-exp', 4)).to.include({ ok: false, status: 422 });
    });

    it('previews the seeded history with secrets redacted and the allowed types [unit]', () => {
      const result = getEvalExportHandler(store, 't-exp', 3);
      if (!result.ok) throw new Error(result.error);
      expect(JSON.stringify(result.data)).to.not.include(SECRET);
      expect(result.data.redactions.length).to.be.greaterThan(0);
      expect(result.data.allowedTypes).to.deep.equal([
        'tool-sequence',
        'llm-judge',
        'deterministic',
      ]);
      expect(result.data.defaultId).to.equal('thread-t-exp-3');
    });

    it('produces a one-scenario suite file that SuiteSchema accepts, with no secret in it [unit]', () => {
      const result = postEvalExportHandler(store, 't-exp', body());
      if (!result.ok) throw new Error(result.error);
      expect(result.data.yaml).to.not.include(SECRET);
      const suite = SuiteSchema.parse(parseYaml(result.data.yaml));
      expect(suite.scenarios).to.have.length(1);
      expect(result.data.filename).to.equal('thread-t-exp-3.yaml');
    });

    it('redacts a secret the user typed into purpose [unit]', () => {
      const result = postEvalExportHandler(
        store,
        't-exp',
        body({ purpose: `repro with ${SECRET}` }),
      );
      if (!result.ok) throw new Error(result.error);
      expect(result.data.yaml).to.not.include(SECRET);
    });

    it('returns 400 when purpose is blank [unit]', () => {
      expect(postEvalExportHandler(store, 't-exp', body({ purpose: '  ' }))).to.include({
        ok: false,
        status: 400,
      });
    });

    it('returns 400 when the type cannot represent the history [unit]', () => {
      const result = postEvalExportHandler(store, 't-exp', body({ type: 'tool-call' }));
      expect(result).to.include({ ok: false, status: 400 });
    });

    it('returns 400 for a malformed body [unit]', () => {
      expect(postEvalExportHandler(store, 't-exp', { seq: 'x' })).to.include({
        ok: false,
        status: 400,
      });
    });

    it('builds llm-judge and deterministic scenarios too [unit]', () => {
      for (const extra of [
        { type: 'llm-judge', rubric: 'lists files' },
        { type: 'deterministic', match: 'contains', expected: 'a.txt' },
      ]) {
        const result = postEvalExportHandler(store, 't-exp', body(extra));
        if (!result.ok) throw new Error(result.error);
        SuiteSchema.parse(parseYaml(result.data.yaml));
      }
    });
  });
});
