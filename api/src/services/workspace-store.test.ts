import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import { configManager } from '../config/env.js';
import {
  TASK_TITLE_MAX_LENGTH,
  WorkspaceStore,
  isSubAgentTask,
  subAgentTaskSql,
  type NewTaskInput,
  type TaskTrackerAssignmentChange,
} from './workspace-store.js';

describe('services/workspace-store', () => {
  describe('recoverRunningQueueEntries() (crash recovery, runs in the constructor)', () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('mirrors a crash-recovered queue entry back onto tasks.status', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      store.dequeueNext(); // tasks.status -> 'running'

      const restarted = new WorkspaceStore(db); // simulates process restart

      expect(restarted.getTask(task.id)!.status).to.equal('ready');
      const entry = restarted.listQueue().find((e) => e.taskId === task.id)!;
      expect(entry.status).to.equal('pending');
      expect(entry.recoveryAttempts).to.equal(1);
    });

    it('escalates to waiting_on_user after a second consecutive crash', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      store.dequeueNext(); // 1st run -> 'running'

      const afterFirstCrash = new WorkspaceStore(db); // 1st restart: retried
      expect(afterFirstCrash.getTask(task.id)!.status).to.equal('ready');

      afterFirstCrash.dequeueNext(); // 2nd run -> 'running' again (same queue row)
      const afterSecondCrash = new WorkspaceStore(db); // 2nd restart: give up, escalate

      const escalated = afterSecondCrash.getTask(task.id)!;
      expect(escalated.status).to.equal('waiting_on_user');
      expect(escalated.assignedTo).to.equal('user');
      // 'failed' entries are excluded from listQueue()'s active-status filter.
      expect(afterSecondCrash.listQueue().find((e) => e.taskId === task.id)).to.equal(undefined);
    });

    it('does not touch a queue entry that is done, failed, or paused at restart time', () => {
      const doneTask = store.createTask({ title: 'done', assignedTo: 'agent' });
      store.enqueueTask(doneTask.id);
      const doneEntry = store.dequeueNext()!;
      store.completeQueueEntry(doneEntry.id, 'done');

      const pausedTask = store.createTask({ title: 'paused', assignedTo: 'agent' });
      store.enqueueTask(pausedTask.id);
      const pausedEntry = store.dequeueNext()!;
      store.parkQueueEntry(pausedEntry.id);

      const restarted = new WorkspaceStore(db);

      expect(restarted.getTask(doneTask.id)!.status).to.equal('done');
      expect(restarted.listQueue().find((e) => e.taskId === doneTask.id)).to.equal(undefined);

      // parkQueueEntry parks the task at 'blocked' — recovery must leave a
      // non-'running' queue row (and its task) alone.
      expect(restarted.getTask(pausedTask.id)!.status).to.equal('blocked');
      const stillPaused = restarted.listQueue().find((e) => e.taskId === pausedTask.id)!;
      expect(stillPaused.status).to.equal('paused');
    });

    it('does not clobber a tasks.status that was separately patched away from running before the crash', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      store.enqueueTask(task.id);
      store.dequeueNext();
      // Simulate the task being cancelled by the user while still marked
      // running in the queue (e.g. a race with the crash itself).
      store.patchTask(task.id, { status: 'cancelled' });

      const restarted = new WorkspaceStore(db);

      expect(restarted.getTask(task.id)!.status).to.equal('cancelled');
    });
  });

  describe('workspace-chat columns (migration 23)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-chat-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('defaults threadId/summaryPath/lastSummarizedMessageId to null on a freshly created workspace', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      expect(ws.threadId).to.equal(null);
      expect(ws.summaryPath).to.equal(null);
      expect(ws.lastSummarizedMessageId).to.equal(null);
    });

    it('patchWorkspace can set and read back all three fields', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const updated = store.patchWorkspace(ws.id, {
        threadId: 'thread-1',
        summaryPath: '.hashbrown/summaries/2026-08-26T00-00-00-000Z.md',
        lastSummarizedMessageId: 'msg-1',
      });
      expect(updated!.threadId).to.equal('thread-1');
      expect(updated!.summaryPath).to.equal('.hashbrown/summaries/2026-08-26T00-00-00-000Z.md');
      expect(updated!.lastSummarizedMessageId).to.equal('msg-1');

      const reloaded = store.getWorkspace(ws.id)!;
      expect(reloaded.threadId).to.equal('thread-1');
    });
  });

  describe('autoApproveShell (migration 40)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-auto-approve-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('defaults to false on a freshly created workspace', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      expect(ws.autoApproveShell).to.equal(false);
    });

    it('createWorkspace persists an explicit true', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w', autoApproveShell: true });
      expect(ws.autoApproveShell).to.equal(true);
      expect(store.getWorkspace(ws.id)!.autoApproveShell).to.equal(true);
    });

    it('patchWorkspace round-trips true and back to false', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });

      const enabled = store.patchWorkspace(ws.id, { autoApproveShell: true });
      expect(enabled!.autoApproveShell).to.equal(true);
      expect(store.getWorkspace(ws.id)!.autoApproveShell).to.equal(true);

      const disabled = store.patchWorkspace(ws.id, { autoApproveShell: false });
      expect(disabled!.autoApproveShell).to.equal(false);
      expect(store.getWorkspace(ws.id)!.autoApproveShell).to.equal(false);
    });
  });

  describe('task automated-execution columns (migration 24)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-task-exec-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('defaults threadId/resumeAnswer to null on a freshly created task', () => {
      const task = store.createTask({ title: 't' });
      expect(task.threadId).to.equal(null);
      expect(task.resumeAnswer).to.equal(null);
    });

    it('patchTask can set and read back both fields', () => {
      const task = store.createTask({ title: 't' });
      const updated = store.patchTask(task.id, {
        threadId: 'thread-1',
        resumeAnswer: 'yes, proceed',
      });
      expect(updated!.threadId).to.equal('thread-1');
      expect(updated!.resumeAnswer).to.equal('yes, proceed');

      const reloaded = store.getTask(task.id)!;
      expect(reloaded.threadId).to.equal('thread-1');
      expect(reloaded.resumeAnswer).to.equal('yes, proceed');
    });

    it('patchTask can clear resumeAnswer back to null', () => {
      const task = store.createTask({ title: 't' });
      store.patchTask(task.id, { resumeAnswer: 'an answer' });
      const cleared = store.patchTask(task.id, { resumeAnswer: null });
      expect(cleared!.resumeAnswer).to.equal(null);
    });
  });

  describe('task creation provenance (migration 36)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-trigger-source-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('defaults triggerSource to "user" when omitted', () => {
      const task = store.createTask({ title: 't' });
      expect(task.triggerSource).to.equal('user');

      const reloaded = store.getTask(task.id)!;
      expect(reloaded.triggerSource).to.equal('user');
    });

    it('persists triggerSource: "webhook" when passed', () => {
      const task = store.createTask({ title: 't', triggerSource: 'webhook' });
      expect(task.triggerSource).to.equal('webhook');

      const reloaded = store.getTask(task.id)!;
      expect(reloaded.triggerSource).to.equal('webhook');
    });
  });

  describe('task model pin (migration 41 — tasks.provider/model)', () => {
    let store: WorkspaceStore;
    let dir: string;

    const PROVIDER = 'model-pin-test-provider';
    const MODEL = 'model-pin-test-model';

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-model-pin-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      configManager.set('providers', []);
      configManager.set('defaultProvider', '');
      rmSync(dir, { recursive: true, force: true });
    });

    it('snapshots the configured system default onto a freshly created task', () => {
      configManager.set('providers', [
        { name: PROVIDER, type: 'ollama', baseUrl: 'http://localhost:11434', defaultModel: MODEL },
      ]);
      configManager.set('defaultProvider', PROVIDER);

      const task = store.createTask({ title: 't' });
      expect(task.provider).to.equal(PROVIDER);
      expect(task.model).to.equal(MODEL);

      const reloaded = store.getTask(task.id)!;
      expect(reloaded.provider).to.equal(PROVIDER);
      expect(reloaded.model).to.equal(MODEL);
    });

    it('leaves provider/model null when no providers are configured yet, rather than failing creation', () => {
      configManager.set('providers', []);
      configManager.set('defaultProvider', '');

      const task = store.createTask({ title: 't' });
      expect(task.provider).to.equal(null);
      expect(task.model).to.equal(null);
    });

    it('patchTask persists a new provider/model pair and can clear it back to null', () => {
      const task = store.createTask({ title: 't' });

      const pinned = store.patchTask(task.id, { provider: PROVIDER, model: MODEL });
      expect(pinned!.provider).to.equal(PROVIDER);
      expect(pinned!.model).to.equal(MODEL);
      expect(store.getTask(task.id)!.provider).to.equal(PROVIDER);
      expect(store.getTask(task.id)!.model).to.equal(MODEL);

      const cleared = store.patchTask(task.id, { provider: null, model: null });
      expect(cleared!.provider).to.equal(null);
      expect(cleared!.model).to.equal(null);
    });
  });

  describe('task archiving (migration 44 — tasks.archived_at)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-task-archiving-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('a freshly created task reads archivedAt as null', () => {
      const task = store.createTask({ title: 't' });
      expect(task.archivedAt).to.equal(null);
    });

    it('archiveTask sets archivedAt without bumping updatedAt', () => {
      const task = store.createTask({ title: 't' });

      const archived = store.archiveTask(task.id)!;

      expect(archived.archivedAt).to.not.equal(null);
      expect(archived.updatedAt).to.equal(task.updatedAt);
      expect(store.getTask(task.id)!.archivedAt).to.equal(archived.archivedAt);
    });

    it('archiveTask returns null for an unknown id', () => {
      expect(store.archiveTask('missing')).to.equal(null);
    });

    it('unarchiveTask clears archivedAt and bumps updatedAt (ADR-0034)', async () => {
      const task = store.createTask({ title: 't' });
      const archived = store.archiveTask(task.id)!;
      await new Promise((resolve) => setTimeout(resolve, 5));

      const unarchived = store.unarchiveTask(task.id)!;

      expect(unarchived.archivedAt).to.equal(null);
      expect(new Date(unarchived.updatedAt).getTime()).to.be.greaterThan(
        new Date(archived.updatedAt).getTime(),
      );
      expect(store.getTask(task.id)!.archivedAt).to.equal(null);
    });

    it('unarchiveTask returns null for an unknown id', () => {
      expect(store.unarchiveTask('missing')).to.equal(null);
    });
  });

  describe('Task File path (migration 45 — tasks.task_file_path)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-task-file-path-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('a freshly created task reads taskFilePath as null', () => {
      const task = store.createTask({ title: 't' });
      expect(task.taskFilePath).to.equal(null);
    });

    it('patchTask persists taskFilePath and round-trips through getTask', () => {
      const task = store.createTask({ title: 't' });

      const patched = store.patchTask(task.id, {
        taskFilePath: '.hashbrown/tasks/20261021000000-' + task.id + '.md',
      })!;

      expect(patched.taskFilePath).to.equal('.hashbrown/tasks/20261021000000-' + task.id + '.md');
      expect(store.getTask(task.id)!.taskFilePath).to.equal(patched.taskFilePath);
    });

    it('patchTask can clear taskFilePath back to null', () => {
      const task = store.createTask({ title: 't' });
      store.patchTask(task.id, { taskFilePath: '.hashbrown/tasks/x-' + task.id + '.md' });

      const cleared = store.patchTask(task.id, { taskFilePath: null })!;

      expect(cleared.taskFilePath).to.equal(null);
    });
  });

  describe('project close process columns (migration 25)', () => {
    let store: WorkspaceStore;
    let dir: string;
    let projectId: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-close-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
      projectId = 'proj-1';
      store.createProject({
        id: projectId,
        name: 'P',
        location: '/tmp/p',
        winCondition: 'ship it',
      });
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('defaults closeIntent/snapshotPath/closeProgress to null on a freshly created project', () => {
      const project = store.getProject(projectId)!;
      expect(project.status).to.equal('active');
      expect(project.closeIntent).to.equal(null);
      expect(project.snapshotPath).to.equal(null);
      expect(project.closeProgress).to.equal(null);
    });

    it('closeProject moves an active project to closing and records the intent', () => {
      const project = store.closeProject(projectId, 'close');
      expect(project!.status).to.equal('closing');
      expect(project!.closeIntent).to.equal('close');
    });

    it('closeProject records abandon intent too', () => {
      const project = store.closeProject(projectId, 'abandon');
      expect(project!.closeIntent).to.equal('abandon');
    });

    it('closeProject refuses a project that is not active', () => {
      store.closeProject(projectId, 'close');
      const second = store.closeProject(projectId, 'close');
      expect(second).to.equal(null);
    });

    it('setSnapshotPath is idempotent and overwrites on a later call', () => {
      store.closeProject(projectId, 'close');
      store.setSnapshotPath(projectId, '/tmp/p/wiki-snapshot-2026-08-28');
      expect(store.getProject(projectId)!.snapshotPath).to.equal('/tmp/p/wiki-snapshot-2026-08-28');
      store.setSnapshotPath(projectId, '/tmp/p/wiki-snapshot-2026-08-29');
      expect(store.getProject(projectId)!.snapshotPath).to.equal('/tmp/p/wiki-snapshot-2026-08-29');
    });

    it('completeClose sets the terminal status, closedAt, and clears closeProgress', () => {
      store.closeProject(projectId, 'abandon');
      store.patchProject(projectId, { closeProgress: { mergeSelections: [] } });
      const closed = store.completeClose(projectId, 'abandoned');
      expect(closed!.status).to.equal('abandoned');
      expect(closed!.closedAt).to.not.equal(null);
      expect(closed!.closeProgress).to.equal(null);
    });

    it('completeClose refuses a project that is not in the closing state', () => {
      const result = store.completeClose(projectId, 'closed');
      expect(result).to.equal(null);
    });

    it('patchProject shallow-merges closeProgress across separate calls', () => {
      store.closeProject(projectId, 'close');
      store.patchProject(projectId, {
        closeProgress: { mergeSelections: [{ filename: 'a.md', targetDomainId: 'user' }] },
      });
      store.patchProject(projectId, {
        closeProgress: {
          dependencySelections: { removeNodeModules: true, removePythonEnv: false },
        },
      });
      const project = store.getProject(projectId)!;
      expect(project.closeProgress?.mergeSelections).to.deep.equal([
        { filename: 'a.md', targetDomainId: 'user' },
      ]);
      expect(project.closeProgress?.dependencySelections).to.deep.equal({
        removeNodeModules: true,
        removePythonEnv: false,
      });
    });

    it('getProjectByWikiId finds the project owning a workspace wiki_id', () => {
      store.patchWorkspace(projectId, { wikiId: 'project-proj-1' });
      const found = store.getProjectByWikiId('project-proj-1');
      expect(found?.id).to.equal(projectId);
    });

    it('getProjectByWikiId returns null for an unowned wiki id', () => {
      expect(store.getProjectByWikiId('user')).to.equal(null);
    });
  });

  describe('listBoundWikiIds()', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-bound-wikis-test-'));
      store = new WorkspaceStore(openDatabase(join(dir, 'test.db')));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('lists each bound wiki id once, even when shared by several workspaces [unit]', () => {
      store.createWorkspace({ name: 'a', location: '/tmp/a', wikiId: 'shared' });
      store.createWorkspace({ name: 'b', location: '/tmp/b', wikiId: 'shared' });
      store.createWorkspace({ name: 'c', location: '/tmp/c', wikiId: 'solo' });
      // A shared wiki must appear once — callers build exclusion lists from
      // this and duplicates would only hide real bugs in the comparison.
      expect(store.listBoundWikiIds().sort()).to.deep.equal(['shared', 'solo']);
    });

    it('omits workspaces without a wiki binding [unit]', () => {
      store.createWorkspace({ name: 'unbound', location: '/tmp/u' });
      expect(store.listBoundWikiIds()).to.deep.equal([]);
    });

    it('includes project wikis, which are bound through their workspace row [unit]', () => {
      store.createProject({
        id: 'p1',
        name: 'proj',
        location: '/tmp/p',
        winCondition: 'done',
        wikiId: 'project-p1',
      });
      expect(store.listBoundWikiIds()).to.deep.equal(['project-p1']);
    });
  });

  describe('task cancel/pause/take-over queue columns (migration 26)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-cancel-abort-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    function makeRunningEntry(title = 't') {
      const task = store.createTask({ title, assignedTo: 'agent' });
      store.enqueueTask(task.id);
      return store.dequeueNext()!;
    }

    it('parkQueueEntry pauses the row with reason "user" and parks the task at "blocked"', () => {
      const entry = makeRunningEntry();
      store.parkQueueEntry(entry.id);

      const row = store.listQueue().find((e) => e.id === entry.id)!;
      expect(row.status).to.equal('paused');
      expect(row.pauseReason).to.equal('user');
      expect(row.pausedAt).to.not.equal(null);
      expect(store.getTask(entry.taskId)!.status).to.equal('blocked');
    });

    it('detachQueueEntry retires the queue row without touching the task at all', () => {
      const entry = makeRunningEntry();
      // Simulate the take-over route handler's synchronous pre-write —
      // detachQueueEntry must leave this completely alone.
      const preWrite = store.patchTask(entry.taskId, { status: 'pending', assignedTo: 'user' })!;

      store.detachQueueEntry(entry.id);

      const row = store.listQueue().find((e) => e.id === entry.id);
      expect(row).to.equal(undefined); // 'cancelled' rows drop out of listQueue()'s active filter
      expect(store.getTask(entry.taskId)).to.deep.equal(preWrite);
    });

    it('completeQueueEntry(id, "cancelled") mirrors onto both tables', () => {
      const entry = makeRunningEntry();
      store.completeQueueEntry(entry.id, 'cancelled');
      expect(store.getTask(entry.taskId)!.status).to.equal('cancelled');
    });

    it('resumePausedEntry un-pauses a parked row and leaves pauseReason/pausedAt intact', () => {
      const entry = makeRunningEntry();
      store.parkQueueEntry(entry.id);
      store.resumePausedEntry(entry.id);

      const row = store.listQueue().find((e) => e.id === entry.id)!;
      expect(row.status).to.equal('pending');
      // Left in place so task-execution.ts can detect a resumed run on the
      // next dequeue and send a continuation-flavored kickoff message.
      expect(row.pauseReason).to.equal('user');
      expect(row.pausedAt).to.not.equal(null);
    });
  });

  describe('findWorkspaceByName()', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-find-by-name-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('finds a workspace by exact name', () => {
      const ws = store.createWorkspace({ name: 'My Workspace', location: '/tmp/w' });
      expect(store.findWorkspaceByName('My Workspace')!.id).to.equal(ws.id);
    });

    it('matches case-insensitively', () => {
      const ws = store.createWorkspace({ name: 'My Workspace', location: '/tmp/w' });
      expect(store.findWorkspaceByName('MY WORKSPACE')!.id).to.equal(ws.id);
      expect(store.findWorkspaceByName('my workspace')!.id).to.equal(ws.id);
    });

    it('returns null when no workspace matches', () => {
      store.createWorkspace({ name: 'My Workspace', location: '/tmp/w' });
      expect(store.findWorkspaceByName('Someone Else')).to.equal(null);
    });
  });

  describe('scope-aware queue (per-workspace/per-Inbox "one running" — issue #160)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-scope-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    function makeQueuedTask(title: string, workspaceId?: string | null) {
      const task = store.createTask({ title, workspaceId, assignedTo: 'agent' });
      return store.enqueueTask(task.id);
    }

    it('dequeueNext() skips a scope with a running entry and dispatches the next eligible one instead', () => {
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const inboxFirst = makeQueuedTask('Inbox first');
      const workspaceTask = makeQueuedTask('Workspace task', workspace.id);
      makeQueuedTask('Inbox second');

      const first = store.dequeueNext()!;
      expect(first.id).to.equal(inboxFirst.id);

      // Inbox scope is now busy — the next dequeue must skip "Inbox second"
      // (position-wise the next pending row) and dispatch the workspace
      // task instead, since its scope is free.
      const second = store.dequeueNext()!;
      expect(second.id).to.equal(workspaceTask.id);

      // Both scopes are now busy — nothing left to dispatch.
      expect(store.dequeueNext()).to.equal(null);
    });

    it('getRunningEntry(scope) returns null for an unrelated scope even while another scope has a running entry', () => {
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const inboxEntry = makeQueuedTask('Inbox task');
      store.dequeueNext();

      expect(store.getRunningEntry('inbox')!.id).to.equal(inboxEntry.id);
      expect(store.getRunningEntry(workspace.id)).to.equal(null);
    });

    it('getRunningEntries() reports every currently-running entry across all scopes', () => {
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      makeQueuedTask('Inbox task');
      makeQueuedTask('Workspace task', workspace.id);

      store.dequeueNext();
      store.dequeueNext();

      const running = store.getRunningEntries();
      expect(running).to.have.length(2);
      expect(running.map((r) => r.task.title).sort()).to.deep.equal([
        'Inbox task',
        'Workspace task',
      ]);
    });
  });

  describe('scope guard vs. a paused (waiting_on_user) task in the same scope', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-scope-pause-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    function makeQueuedTask(title: string, workspaceId?: string | null) {
      const task = store.createTask({ title, workspaceId, assignedTo: 'agent' });
      return store.enqueueTask(task.id);
    }

    // Reproduces the reported cascading-failure bug: task-execution.ts's
    // interrupt (HITL approval) path closes the queue row ('done') before
    // the task itself settles at 'waiting_on_user' — see that file's
    // `store.completeQueueEntry(entry.id, 'done')` immediately followed by
    // `store.patchTask(task.id, { status: 'waiting_on_user', ... })`. Until
    // the fix, dequeueNext()'s scope-occupancy check only looks at
    // task_queue.status = 'running', so it reads the workspace scope as free
    // the instant that queue row closes — even though the task is only
    // paused, not actually finished — and immediately dispatches the next
    // queued task onto the *same* workspace thread the paused task is still
    // mid-conversation on.
    it('does not dequeue a second task in the same workspace while the first is waiting_on_user', () => {
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const first = makeQueuedTask('First task', workspace.id);
      makeQueuedTask('Second task', workspace.id);

      const dequeued = store.dequeueNext()!;
      expect(dequeued.id).to.equal(first.id);

      // Mirrors task-execution.ts's interrupt path exactly: the queue row
      // closes out even though the task is only pausing, not finishing.
      store.completeQueueEntry(dequeued.id, 'done');
      store.patchTask(dequeued.taskId, { status: 'waiting_on_user', assignedTo: 'user' });

      // The workspace scope must still read as occupied — "Second task"
      // must not be dispatched onto the same thread while "First task" is
      // still mid-approval, unresolved.
      expect(store.dequeueNext()).to.equal(null);
    });

    it('frees the scope again once the paused task is actually resumed and completes', () => {
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const first = makeQueuedTask('First task', workspace.id);
      const second = makeQueuedTask('Second task', workspace.id);

      const dequeued = store.dequeueNext()!;
      expect(dequeued.id).to.equal(first.id);
      store.completeQueueEntry(dequeued.id, 'done');
      store.patchTask(dequeued.taskId, { status: 'waiting_on_user', assignedTo: 'user' });
      expect(store.dequeueNext()).to.equal(null);

      // The user answers the approval prompt — mirrors the /hitl route's
      // task re-enqueue branch (workspace-chat.route.ts): the task goes
      // back to 'ready'/'agent' and a fresh queue row is enqueued.
      store.patchTask(dequeued.taskId, { status: 'ready', assignedTo: 'agent' });
      const resumed = store.enqueueTask(dequeued.taskId);

      // Now that the paused task is no longer waiting_on_user, the scope is
      // free again — one of the two pending rows (resumed "First task" or
      // still-queued "Second task") should dispatch.
      const next = store.dequeueNext()!;
      expect([resumed.id, second.id]).to.include(next.id);
    });
  });

  describe('HITL park/resume (parkQueueEntryForHitl / resumePausedEntry) — no queue-position starvation', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-hitl-park-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    function makeQueuedTask(title: string, workspaceId?: string | null) {
      const task = store.createTask({ title, workspaceId, assignedTo: 'agent' });
      return store.enqueueTask(task.id);
    }

    it('parks the row (paused, pause_reason chat) and lands the task at waiting_on_user, not blocked', () => {
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const entry = makeQueuedTask('Task', workspace.id);
      const dequeued = store.dequeueNext()!;
      expect(dequeued.id).to.equal(entry.id);

      store.parkQueueEntryForHitl(dequeued.id);

      const task = store.getTask(dequeued.taskId)!;
      expect(task.status).to.equal('waiting_on_user');
      expect(task.assignedTo).to.equal('user');

      const queueEntry = store.listQueue().find((q) => q.id === dequeued.id)!;
      expect(queueEntry.status).to.equal('paused');
      expect(queueEntry.pauseReason).to.equal('chat');
    });

    it('does not release a pending dependent — waiting_on_user satisfies no dependency edge, not even whileBlocked', () => {
      const a = store.createTask({ title: 'a', assignedTo: 'agent' });
      store.patchTask(a.id, { status: 'ready' });
      const entry = store.enqueueTask(a.id);
      const b = store.createTask({ title: 'b' }); // stays 'pending'
      store.addTaskDependency(b.id, a.id, { whileBlocked: true });

      store.dequeueNext();
      store.parkQueueEntryForHitl(entry.id);

      expect(store.getTask(b.id)!.status).to.equal('pending');
    });

    it("a HITL-parked task keeps its original queue position across resume — a later sibling can't cut in front of it", () => {
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const first = makeQueuedTask('First task', workspace.id);
      const second = makeQueuedTask('Second task', workspace.id);

      const dequeued = store.dequeueNext()!;
      expect(dequeued.id).to.equal(first.id);

      // First task hits an approval interrupt.
      store.parkQueueEntryForHitl(dequeued.id);
      expect(store.dequeueNext()).to.equal(null); // scope still occupied

      // The human answers the prompt — mirrors the /hitl route's task
      // branch (workspace-chat.route.ts), minus resumeAnswer, which this
      // store-level test has no reason to thread through.
      store.patchTask(dequeued.taskId, { status: 'ready', assignedTo: 'agent' });
      store.resumePausedEntry(dequeued.id);

      // The SAME row, at its original position, is what comes back — not a
      // fresh row appended behind "Second task".
      const next = store.dequeueNext()!;
      expect(next.id).to.equal(dequeued.id);
      expect(next.id).not.to.equal(second.id);
    });

    it('contrast: the old completeQueueEntry + enqueueTask pattern lets a later sibling starve the resumed task', () => {
      const workspace = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const first = makeQueuedTask('First task', workspace.id);
      const second = makeQueuedTask('Second task', workspace.id);

      const dequeued = store.dequeueNext()!;
      store.completeQueueEntry(dequeued.id, 'done');
      store.patchTask(dequeued.taskId, { status: 'waiting_on_user', assignedTo: 'user' });

      store.patchTask(dequeued.taskId, { status: 'ready', assignedTo: 'agent' });
      const resumedEntry = store.enqueueTask(dequeued.taskId); // fresh row, back of the queue

      // "Second task"'s original (earlier) position beats the resumed
      // task's brand-new (later) one — this is the starvation bug.
      const next = store.dequeueNext()!;
      expect(next.id).to.equal(second.id);
      expect(next.id).not.to.equal(resumedEntry.id);
    });
  });

  describe("sub-agent tooling columns and helpers (origin='agent' — issue #161, migration 27)", () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-subagent-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it("defaults an ordinary task to origin='user' with null parent/dispatch/role columns", () => {
      const task = store.createTask({ title: 'ordinary' });
      expect(task.origin).to.equal('user');
      expect(task.parentThreadId).to.equal(null);
      expect(task.dispatchGroupId).to.equal(null);
      expect(task.role).to.equal(null);
    });

    it("createSubAgentTask() creates an origin='agent' row, ready/assigned to agent, and enqueues it", () => {
      const task = store.createSubAgentTask({
        role: 'researcher',
        goal: 'Find the answer',
        parentThreadId: 'parent-thread-1',
        dispatchGroupId: 'group-1',
      });

      expect(task.origin).to.equal('agent');
      expect(task.title).to.equal('Find the answer');
      expect(task.description).to.equal('Find the answer');
      expect(task.parentThreadId).to.equal('parent-thread-1');
      expect(task.dispatchGroupId).to.equal('group-1');
      expect(task.role).to.equal('researcher');
      expect(task.status).to.equal('ready');
      expect(task.assignedTo).to.equal('agent');

      const entry = store.listQueue().find((e) => e.taskId === task.id);
      expect(entry).to.not.equal(undefined);
      expect(entry!.status).to.equal('pending');
    });

    it('createSubAgentTask() truncates an over-length goal into title but keeps it verbatim in description [unit]', () => {
      const goal =
        'Answer this question about an n8n workflow: how does the Gate node use the output of the Get Decisions node? Trace the connections graph and quote the relevant code.';
      expect(goal.length).to.be.greaterThan(TASK_TITLE_MAX_LENGTH);

      const task = store.createSubAgentTask({
        role: 'researcher',
        goal,
        parentThreadId: 'parent-thread-1',
        dispatchGroupId: 'group-1',
      });

      expect(task.title).to.equal(goal.slice(0, TASK_TITLE_MAX_LENGTH));
      expect(task.title.length).to.equal(TASK_TITLE_MAX_LENGTH);
      expect(task.description).to.equal(goal);
    });

    it("dequeueNext() dispatches an origin='agent' row even while its own scope has a running entry", () => {
      // A regular Inbox task occupies the Inbox scope...
      const inboxTask = store.createTask({ title: 'inbox', assignedTo: 'agent' });
      store.patchTask(inboxTask.id, { status: 'ready' });
      store.enqueueTask(inboxTask.id);
      const runningInbox = store.dequeueNext()!;
      expect(runningInbox.taskId).to.equal(inboxTask.id);

      // ...but a sub-agent task (also workspaceId=null -> 'inbox' scope) must
      // still dequeue immediately, unblocked by the scope accounting that
      // gates ordinary tasks — see docs/superpowers/specs/2026-09-09-sub-agent-tooling-design.md §2.
      const subAgentTask = store.createSubAgentTask({
        role: 'researcher',
        goal: 'sub-agent goal',
        parentThreadId: 'parent-thread-1',
        dispatchGroupId: 'group-1',
      });

      const dispatched = store.dequeueNext()!;
      expect(dispatched).to.not.equal(null);
      expect(dispatched.taskId).to.equal(subAgentTask.id);
    });

    it("getRunningEntry(scope) excludes a running origin='agent' row from scope accounting", () => {
      const subAgentTask = store.createSubAgentTask({
        role: 'researcher',
        goal: 'sub-agent goal',
        parentThreadId: 'parent-thread-1',
        dispatchGroupId: 'group-1',
      });
      const entry = store.dequeueNext()!;
      expect(entry.taskId).to.equal(subAgentTask.id);

      // Even though the sub-agent's own queue row is 'running', the Inbox
      // scope must still read as free.
      expect(store.getRunningEntry('inbox')).to.equal(null);
      // getRunningEntries() (no scope filter, used for "what's running" UI)
      // still reports it.
      expect(store.getRunningEntries().map((e) => e.taskId)).to.include(subAgentTask.id);
    });

    it('countPendingSiblings() counts non-terminal siblings sharing dispatchGroupId, excluding the given task and terminal ones', () => {
      const a = store.createSubAgentTask({
        role: 'r',
        goal: 'a',
        parentThreadId: 'p',
        dispatchGroupId: 'group-x',
      });
      const b = store.createSubAgentTask({
        role: 'r',
        goal: 'b',
        parentThreadId: 'p',
        dispatchGroupId: 'group-x',
      });
      const c = store.createSubAgentTask({
        role: 'r',
        goal: 'c',
        parentThreadId: 'p',
        dispatchGroupId: 'group-x',
      });

      // All three still pending.
      expect(store.countPendingSiblings('group-x', a.id)).to.equal(2);

      // Complete b — only c remains pending alongside a.
      const bEntry = store.listQueue().find((e) => e.taskId === b.id)!;
      store.completeQueueEntry(bEntry.id, 'done');
      expect(store.countPendingSiblings('group-x', a.id)).to.equal(1);

      // Complete c too — none remain.
      const cEntry = store.listQueue().find((e) => e.taskId === c.id)!;
      store.completeQueueEntry(cEntry.id, 'failed');
      expect(store.countPendingSiblings('group-x', a.id)).to.equal(0);

      // A task from a different dispatch group never counts.
      store.createSubAgentTask({
        role: 'r',
        goal: 'unrelated',
        parentThreadId: 'p',
        dispatchGroupId: 'group-y',
      });
      expect(store.countPendingSiblings('group-x', a.id)).to.equal(0);
    });

    it("recoverRunningQueueEntries() marks an exhausted origin='agent' row failed (not waiting_on_user) and queues it for notification", () => {
      const task = store.createSubAgentTask({
        role: 'researcher',
        goal: 'sub-agent goal',
        parentThreadId: 'parent-thread-1',
        dispatchGroupId: 'group-1',
      });
      store.dequeueNext(); // -> 'running'

      const afterFirstCrash = new WorkspaceStore(db); // 1st restart: retried
      expect(afterFirstCrash.getTask(task.id)!.status).to.equal('ready');
      expect(afterFirstCrash.drainPendingSubAgentCrashNotifications()).to.deep.equal([]);

      afterFirstCrash.dequeueNext(); // 2nd run -> 'running' again
      const afterSecondCrash = new WorkspaceStore(db); // 2nd restart: give up

      const recovered = afterSecondCrash.getTask(task.id)!;
      expect(recovered.status).to.equal('failed');
      expect(recovered.assignedTo).to.equal('agent'); // unlike origin='user', never escalated to 'user'

      const pending = afterSecondCrash.drainPendingSubAgentCrashNotifications();
      expect(pending.map((p) => p.task.id)).to.deep.equal([task.id]);
      // No run thread was ever minted (executeTask() never ran in this
      // test — only dequeueNext()), so there's genuinely nothing to link.
      expect(pending[0]!.runThreadId).to.equal(null);
      // Draining is destructive — a second call returns nothing left.
      expect(afterSecondCrash.drainPendingSubAgentCrashNotifications()).to.deep.equal([]);
    });

    it("recoverRunningQueueEntries() carries the crashed run's own thread id when one was already minted", () => {
      const task = store.createSubAgentTask({
        role: 'researcher',
        goal: 'sub-agent goal',
        parentThreadId: 'parent-thread-1',
        dispatchGroupId: 'group-1',
      });
      const entry = store.dequeueNext()!; // -> 'running'
      // As task-execution.ts would on the run's first start.
      store.setQueueEntryThread(entry.id, 'run-thread-1');

      const afterFirstCrash = new WorkspaceStore(db); // 1st restart: retried
      afterFirstCrash.dequeueNext(); // 2nd run -> 'running' again
      const afterSecondCrash = new WorkspaceStore(db); // 2nd restart: give up

      const pending = afterSecondCrash.drainPendingSubAgentCrashNotifications();
      expect(pending).to.deep.equal([
        { task: afterSecondCrash.getTask(task.id)!, runThreadId: 'run-thread-1' },
      ]);
    });

    it("listTasks() excludes origin='agent' rows even when they'd otherwise match every filter", () => {
      const subAgentTask = store.createSubAgentTask({
        role: 'researcher',
        goal: 'sub-agent goal',
        parentThreadId: 'parent-thread-1',
        dispatchGroupId: 'group-1',
      });

      expect(store.listTasks({})).to.deep.equal([]);
      expect(store.listTasks({ status: subAgentTask.status })).to.deep.equal([]);
      expect(store.listTasks({ workspaceId: subAgentTask.workspaceId })).to.deep.equal([]);
    });
  });

  describe('createTasks() (batch task creation for the create_tasks agent tool)', () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-create-tasks-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('creates every row ready/assigned to agent, each with its own queue entry', () => {
      const tasks = store.createTasks([{ title: 'a' }, { title: 'b' }, { title: 'c' }]);

      expect(tasks).to.have.length(3);
      for (const task of tasks) {
        expect(task.status).to.equal('ready');
        expect(task.assignedTo).to.equal('agent');
        const entry = store.listQueue().find((e) => e.taskId === task.id);
        expect(entry).to.not.equal(undefined);
        expect(entry!.status).to.equal('pending');
      }
    });

    it('returns rows in input order, not insertion/alphabetical order', () => {
      const tasks = store.createTasks([{ title: 'c' }, { title: 'a' }, { title: 'b' }]);
      expect(tasks.map((t) => t.title)).to.deep.equal(['c', 'a', 'b']);
    });

    it('round-trips a plan checklist through JSON storage', () => {
      const [task] = store.createTasks([
        { title: 'with plan', plan: [{ step: 'write code', done: false }] },
      ]);
      expect(task.plan).to.deep.equal([{ step: 'write code', done: false }]);
    });

    it('stamps tracker fields onto the created row', () => {
      const [task] = store.createTasks([
        { title: 'linked', trackerType: 'github', trackerId: 'owner/repo#42' },
      ]);
      expect(task.trackerType).to.equal('github');
      expect(task.trackerId).to.equal('owner/repo#42');
    });

    it('rolls back the entire batch if any row fails to insert (atomicity)', () => {
      expect(() =>
        store.createTasks([
          { title: 'first' },
          { title: 'second', workspaceId: 'does-not-exist' }, // FK violation
          { title: 'third' },
        ]),
      ).to.throw();

      expect(store.listTasks({})).to.deep.equal([]);
      expect(store.listQueue()).to.deep.equal([]);
    });

    it('leaves a task with dependsOnIndexes at pending instead of ready/enqueued', () => {
      const [first, second] = store.createTasks([
        { title: 'first' },
        { title: 'second', dependsOnIndexes: [0] },
      ]);

      expect(first!.status).to.equal('ready');
      expect(second!.status).to.equal('pending');
      expect(store.listQueue().some((e) => e.taskId === second!.id)).to.equal(false);
      const deps = store.listTaskDependencies(second!.id);
      expect(deps).to.have.length(1);
      expect(deps[0]!.dependsOnTaskId).to.equal(first!.id);
    });

    it('rolls back the whole batch if a dependsOnIndexes entry is not an earlier index', () => {
      expect(() =>
        store.createTasks([
          { title: 'first', dependsOnIndexes: [1] }, // forward reference
          { title: 'second' },
        ]),
      ).to.throw(/earlier task/);

      expect(store.listTasks({})).to.deep.equal([]);
    });

    it('rolls back the whole batch if a dependsOnIndexes entry references itself', () => {
      expect(() => store.createTasks([{ title: 'first', dependsOnIndexes: [0] }])).to.throw(
        /earlier task/,
      );

      expect(store.listTasks({})).to.deep.equal([]);
    });

    const REPEAT_CONFIG = {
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
    };

    it('sends a cron-triggered, zero-dependency task onto its schedule instead of the queue', () => {
      const [task] = store.createTasks([
        { title: 'nightly', triggerType: 'cron_repeat', triggerConfig: REPEAT_CONFIG },
      ]);

      expect(task!.status).to.equal('scheduled');
      expect(store.listQueue().some((e) => e.taskId === task!.id)).to.equal(false);
    });

    it('still leaves a cron-triggered dependent at pending until its dependency exists', () => {
      const [first, second] = store.createTasks([
        { title: 'first' },
        {
          title: 'nightly, gated on first',
          dependsOnIndexes: [0],
          triggerType: 'cron_repeat',
          triggerConfig: REPEAT_CONFIG,
        },
      ]);

      expect(first!.status).to.equal('ready');
      expect(second!.status).to.equal('pending');
      expect(store.listQueue().some((e) => e.taskId === second!.id)).to.equal(false);
    });
  });

  // docs/superpowers/specs/2026-12-14-user-assigned-tasks-design.md: an
  // automation (e.g. a daily homelab review) can leave the user a to-do. It
  // stays open until the user closes it, and a re-run must not duplicate it.
  describe('user-assigned tasks', () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;
    let workspaceId: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-user-task-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
      workspaceId = store.createWorkspace({ name: 'Homelab', location: '/tmp/homelab' }).id;
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    const userTask = (title: string, overrides: Partial<NewTaskInput> = {}): NewTaskInput => ({
      workspaceId,
      title,
      assignedTo: 'user',
      ...overrides,
    });

    it(`createTasks leaves a user-assigned task pending and never enqueues it [unit]`, () => {
      const [task] = store.createTasks([userTask('Upgrade pve-01')]);

      expect(task!.status).to.equal('pending');
      expect(task!.assignedTo).to.equal('user');
      expect(store.listQueue().some((e) => e.taskId === task!.id)).to.equal(false);
    });

    it(`reuses an open user-assigned task with the same title instead of duplicating it [unit]`, () => {
      const first = store.createTask(userTask('Upgrade pve-01'));
      const second = store.createTask(userTask('Upgrade pve-01'));

      expect(second.reused).to.equal(true);
      expect(second.id).to.equal(first.id);
      expect(store.listTasks({ workspaceId, assignedTo: 'user' })).to.have.length(1);
    });

    it(`matches titles ignoring surrounding whitespace and letter case [unit]`, () => {
      const first = store.createTask(userTask('Upgrade pve-01'));
      const second = store.createTask(userTask('  upgrade PVE-01 '));

      expect(second.reused).to.equal(true);
      expect(second.id).to.equal(first.id);
    });

    it(`creates a fresh task once the earlier one is done [unit]`, () => {
      const first = store.createTask(userTask('Upgrade pve-01'));
      store.patchTask(first.id, { status: 'done' });

      const second = store.createTask(userTask('Upgrade pve-01'));

      expect(second.reused).to.not.equal(true);
      expect(second.id).to.not.equal(first.id);
    });

    it(`creates a fresh task once the earlier one is cancelled [unit]`, () => {
      const first = store.createTask(userTask('Upgrade pve-01'));
      store.patchTask(first.id, { status: 'cancelled' });

      const second = store.createTask(userTask('Upgrade pve-01'));

      expect(second.reused).to.not.equal(true);
    });

    it(`does not treat an agent-assigned task with the same title as a duplicate [unit]`, () => {
      store.createTask({ workspaceId, title: 'Upgrade pve-01', assignedTo: 'agent' });

      const created = store.createTask(userTask('Upgrade pve-01'));

      expect(created.reused).to.not.equal(true);
    });

    it(`does not reuse a user-assigned task from another workspace [unit]`, () => {
      const other = store.createWorkspace({ name: 'Other', location: '/tmp/other' });
      store.createTask(userTask('Upgrade pve-01', { workspaceId: other.id }));

      const created = store.createTask(userTask('Upgrade pve-01'));

      expect(created.reused).to.not.equal(true);
    });

    it(`dedups the second of two same-titled user tasks in one batch [unit]`, () => {
      const [a, b] = store.createTasks([userTask('Upgrade pve-01'), userTask('Upgrade pve-01')]);

      expect(b!.id).to.equal(a!.id);
      expect(store.listTasks({ workspaceId, assignedTo: 'user' })).to.have.length(1);
    });

    it(`rejects a batch where a task depends on a user-assigned task [unit]`, () => {
      expect(() =>
        store.createTasks([
          userTask('Upgrade pve-01'),
          { workspaceId, title: 'Verify pve-01', assignedTo: 'agent', dependsOnIndexes: [0] },
        ]),
      ).to.throw(/assigned to the user/);
      expect(store.listTasks({ workspaceId })).to.have.length(0);
    });

    it(`rejects a user-assigned task that depends on another task [unit]`, () => {
      expect(() =>
        store.createTasks([
          { workspaceId, title: 'Check updates', assignedTo: 'agent' },
          userTask('Upgrade pve-01', { dependsOnIndexes: [0] }),
        ]),
      ).to.throw(/assigned to the user/);
    });

    it(`listTasks filters by assignedTo [unit]`, () => {
      store.createTask(userTask('Upgrade pve-01'));
      store.createTask({ workspaceId, title: 'Summarise log', assignedTo: 'agent' });

      const mine = store.listTasks({ workspaceId, assignedTo: 'user' });

      expect(mine.map((t) => t.title)).to.deep.equal(['Upgrade pve-01']);
    });
  });

  // Issue #365 / docs/superpowers/specs/2026-11-06-scheduled-task-dedup-design.md
  // / GLOSSARY.md's "Scheduled Task Deduplication": createTask/createTasks
  // must not insert a second row for a cron_once/cron_repeat task that
  // already shares an existing task's Duplicate Signature, Matching Time
  // Slot, and trackerId — it should return the existing task (reused: true)
  // untouched instead.
  describe('createTask()/createTasks() scheduled task deduplication (Issue #365)', () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-task-dedup-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    const CRON_ONCE_CONFIG = {
      fireAt: '2026-11-06T13:05:00.000Z',
      timezone: 'UTC',
      enabled: true,
      enabledAt: '2026-11-06T12:00:00.000Z',
      lastFiredAt: null,
    };

    const CRON_REPEAT_CONFIG = {
      expression: '0 9 * * *',
      timezone: 'UTC',
      enabled: true,
      maxIterations: null,
      stopAfter: null,
      maxConsecutiveFailures: 3,
      enabledAt: '2026-01-01T00:00:00.000Z',
      lastFiredAt: null,
      consecutiveFailures: 0,
      pausedReason: null,
    };

    it('reuses an existing cron_once task whose fireAt is within tolerance', () => {
      const first = store.createTask({
        title: 'One-off Scheduler trigger test',
        triggerType: 'cron_once',
        triggerConfig: { ...CRON_ONCE_CONFIG, fireAt: '2026-11-06T13:04:16.000Z' },
      });

      const second = store.createTask({
        title: 'One-off Scheduler trigger test',
        triggerType: 'cron_once',
        triggerConfig: { ...CRON_ONCE_CONFIG, fireAt: '2026-11-06T13:05:32.000Z' },
      });

      expect(second.reused).to.equal(true);
      expect(second.id).to.equal(first.id);
      expect(store.listTasks({})).to.have.length(1);
    });

    it('does not reuse a cron_once task whose fireAt is outside the tolerance window', () => {
      store.createTask({
        title: 'One-off Scheduler trigger test',
        triggerType: 'cron_once',
        triggerConfig: { ...CRON_ONCE_CONFIG, fireAt: '2026-11-06T13:00:00.000Z' },
      });

      const second = store.createTask({
        title: 'One-off Scheduler trigger test',
        triggerType: 'cron_once',
        triggerConfig: { ...CRON_ONCE_CONFIG, fireAt: '2026-11-06T13:30:00.000Z' },
      });

      expect(second.reused).to.not.equal(true);
      expect(store.listTasks({})).to.have.length(2);
    });

    it('does not reuse across different workspaces', () => {
      const wsA = store.createWorkspace({ name: 'A', location: '/tmp/a' });
      const wsB = store.createWorkspace({ name: 'B', location: '/tmp/b' });

      store.createTask({
        title: 'Verify',
        workspaceId: wsA.id,
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });
      const second = store.createTask({
        title: 'Verify',
        workspaceId: wsB.id,
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });

      expect(second.reused).to.not.equal(true);
      expect(store.listTasks({})).to.have.length(2);
    });

    it('does not reuse a task linked to a different trackerId', () => {
      store.createTask({
        title: 'Verify',
        trackerId: 'owner/repo#1',
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });
      const second = store.createTask({
        title: 'Verify',
        trackerId: 'owner/repo#2',
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });

      expect(second.reused).to.not.equal(true);
      expect(store.listTasks({})).to.have.length(2);
    });

    it('does not reuse a task with a different description', () => {
      store.createTask({
        title: 'Verify',
        description: 'first',
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });
      const second = store.createTask({
        title: 'Verify',
        description: 'second',
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });

      expect(second.reused).to.not.equal(true);
      expect(store.listTasks({})).to.have.length(2);
    });

    it('reuses an existing cron_repeat task with an identical expression and timezone', () => {
      const first = store.createTask({
        title: 'Nightly summary',
        triggerType: 'cron_repeat',
        triggerConfig: CRON_REPEAT_CONFIG,
      });
      const second = store.createTask({
        title: 'Nightly summary',
        triggerType: 'cron_repeat',
        triggerConfig: CRON_REPEAT_CONFIG,
      });

      expect(second.reused).to.equal(true);
      expect(second.id).to.equal(first.id);
      expect(store.listTasks({})).to.have.length(1);
    });

    it('does not reuse a cron_repeat task with a different expression', () => {
      store.createTask({
        title: 'Nightly summary',
        triggerType: 'cron_repeat',
        triggerConfig: CRON_REPEAT_CONFIG,
      });
      const second = store.createTask({
        title: 'Nightly summary',
        triggerType: 'cron_repeat',
        triggerConfig: { ...CRON_REPEAT_CONFIG, expression: '0 10 * * *' },
      });

      expect(second.reused).to.not.equal(true);
      expect(store.listTasks({})).to.have.length(2);
    });

    it('counts a done or cancelled existing task as a match (status is not a filter)', () => {
      const first = store.createTask({
        title: 'One-off Scheduler trigger test',
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });
      store.patchTask(first.id, { status: 'done' });

      const second = store.createTask({
        title: 'One-off Scheduler trigger test',
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });

      expect(second.reused).to.equal(true);
      expect(second.id).to.equal(first.id);
      expect(store.listTasks({})).to.have.length(1);
    });

    it('leaves the reused task entirely unmodified — no updatedAt bump, no status change', () => {
      const first = store.createTask({
        title: 'One-off Scheduler trigger test',
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });
      store.patchTask(first.id, { status: 'done' });
      const before = store.getTask(first.id)!;

      store.createTask({
        title: 'One-off Scheduler trigger test',
        triggerType: 'cron_once',
        triggerConfig: CRON_ONCE_CONFIG,
      });

      const after = store.getTask(first.id)!;
      expect(after).to.deep.equal(before);
    });

    it('reuses a duplicate entry within the same createTasks() batch, in list order', () => {
      const [first, second] = store.createTasks([
        {
          title: 'One-off Scheduler trigger test',
          triggerType: 'cron_once',
          triggerConfig: CRON_ONCE_CONFIG,
        },
        {
          title: 'One-off Scheduler trigger test',
          triggerType: 'cron_once',
          triggerConfig: CRON_ONCE_CONFIG,
        },
      ]);

      expect(first!.reused).to.not.equal(true);
      expect(second!.reused).to.equal(true);
      expect(second!.id).to.equal(first!.id);
      expect(store.listTasks({})).to.have.length(1);
    });

    it('does not re-schedule or re-enqueue a reused task via createTasks()', () => {
      const [scheduled] = store.createTasks([
        {
          title: 'One-off Scheduler trigger test',
          triggerType: 'cron_once',
          triggerConfig: CRON_ONCE_CONFIG,
        },
      ]);
      const before = store.getTask(scheduled!.id)!;

      const [, duplicate] = store.createTasks([
        { title: 'unrelated' },
        {
          title: 'One-off Scheduler trigger test',
          triggerType: 'cron_once',
          triggerConfig: CRON_ONCE_CONFIG,
        },
      ]);

      expect(duplicate!.reused).to.equal(true);
      const after = store.getTask(scheduled!.id)!;
      expect(after).to.deep.equal(before);
      expect(store.listQueue().some((e) => e.taskId === scheduled!.id)).to.equal(false);
    });
  });

  describe('task dependencies (schema, CRUD, gating)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('round-trips a dependency through add/list/remove', () => {
      const a = store.createTask({ title: 'a' });
      const b = store.createTask({ title: 'b' });

      const dep = store.addTaskDependency(b.id, a.id, {
        requireSuccess: false,
        whileBlocked: true,
      });
      expect(dep.taskId).to.equal(b.id);
      expect(dep.dependsOnTaskId).to.equal(a.id);
      expect(dep.requireSuccess).to.equal(false);
      expect(dep.whileBlocked).to.equal(true);

      expect(store.listTaskDependencies(b.id).map((d) => d.id)).to.deep.equal([dep.id]);
      expect(store.listDependents(a.id).map((d) => d.id)).to.deep.equal([dep.id]);

      store.removeTaskDependency(dep.id);
      expect(store.listTaskDependencies(b.id)).to.deep.equal([]);
      expect(store.listDependents(a.id)).to.deep.equal([]);
    });

    it('defaults to requireSuccess=true, whileBlocked=false when opts are omitted', () => {
      const a = store.createTask({ title: 'a' });
      const b = store.createTask({ title: 'b' });
      const dep = store.addTaskDependency(b.id, a.id);
      expect(dep.requireSuccess).to.equal(true);
      expect(dep.whileBlocked).to.equal(false);
    });

    describe('isTaskReady()', () => {
      it('requireSuccess=true: satisfied only when the target is done', () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: true });

        expect(store.isTaskReady(b.id)).to.equal(false); // a is still 'pending'

        store.patchTask(a.id, { status: 'blocked' });
        expect(store.isTaskReady(b.id)).to.equal(false); // blocked doesn't count without whileBlocked

        store.patchTask(a.id, { status: 'failed' });
        expect(store.isTaskReady(b.id)).to.equal(false); // failed never satisfies requireSuccess

        store.patchTask(a.id, { status: 'done' });
        expect(store.isTaskReady(b.id)).to.equal(true);
      });

      it('requireSuccess=false: satisfied by any terminal state', () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: false });

        expect(store.isTaskReady(b.id)).to.equal(false);

        for (const status of ['done', 'failed', 'cancelled'] as const) {
          store.patchTask(a.id, { status });
          expect(store.isTaskReady(b.id), `status=${status}`).to.equal(true);
        }

        store.patchTask(a.id, { status: 'blocked' });
        expect(store.isTaskReady(b.id)).to.equal(false); // not terminal
      });

      it('whileBlocked=true: the target reaching blocked also satisfies the edge', () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: true, whileBlocked: true });

        store.patchTask(a.id, { status: 'blocked' });
        expect(store.isTaskReady(b.id)).to.equal(true);

        store.patchTask(a.id, { status: 'failed' });
        expect(store.isTaskReady(b.id)).to.equal(false); // whileBlocked never rescues failed
      });

      it("whileBlocked=true: a target blocked/'awaiting_children' does NOT satisfy the edge — that's a cohort holder mid-run, not a human pause [unit]", () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: true, whileBlocked: true });

        store.patchTask(a.id, { status: 'blocked', blockedReason: 'awaiting_children' });
        expect(store.isTaskReady(b.id)).to.equal(false);

        store.patchTask(a.id, { status: 'blocked', blockedReason: null });
        expect(store.isTaskReady(b.id)).to.equal(true); // a plain human pause still satisfies it
      });

      it('requires every edge to be satisfied (AND across multiple dependencies)', () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        const c = store.createTask({ title: 'c' });
        store.addTaskDependency(c.id, a.id);
        store.addTaskDependency(c.id, b.id);

        store.patchTask(a.id, { status: 'done' });
        expect(store.isTaskReady(c.id)).to.equal(false); // b not done yet

        store.patchTask(b.id, { status: 'done' });
        expect(store.isTaskReady(c.id)).to.equal(true);
      });
    });

    describe('hasBrokenDependency()', () => {
      it('is true when a requireSuccess target fails or is cancelled', () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: true });

        expect(store.hasBrokenDependency(b.id)).to.equal(false);
        store.patchTask(a.id, { status: 'failed' });
        expect(store.hasBrokenDependency(b.id)).to.equal(true);
      });

      it('is false when requireSuccess is false, even if the target fails', () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: false });

        store.patchTask(a.id, { status: 'failed' });
        expect(store.hasBrokenDependency(b.id)).to.equal(false);
      });
    });

    describe('releaseEligibleDependents() via completeQueueEntry/parkQueueEntry', () => {
      it('auto-readies and enqueues a pending dependent once its dependency completes successfully', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entry = store.enqueueTask(a.id);
        const b = store.createTask({ title: 'b' }); // stays 'pending'
        store.addTaskDependency(b.id, a.id);

        store.completeQueueEntry(entry.id, 'done');

        const updatedB = store.getTask(b.id)!;
        expect(updatedB.status).to.equal('ready');
        expect(updatedB.assignedTo).to.equal('agent');
        expect(store.listQueue().some((q) => q.taskId === b.id)).to.equal(true);
      });

      it('auto-blocks a pending dependent (with a reason) when its required dependency fails', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entry = store.enqueueTask(a.id);
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: true });

        store.completeQueueEntry(entry.id, 'failed');

        const updatedB = store.getTask(b.id)!;
        expect(updatedB.status).to.equal('blocked');
        expect(updatedB.blockedReason).to.equal('dependency_failed');
        expect(store.listQueue().some((q) => q.taskId === b.id)).to.equal(false);
      });

      it('leaves a pending dependent alone when its dependency merely fails and requireSuccess is false', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entry = store.enqueueTask(a.id);
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: false });

        store.completeQueueEntry(entry.id, 'failed');

        const updatedB = store.getTask(b.id)!;
        expect(updatedB.status).to.equal('ready'); // satisfied: any terminal state
      });

      it('releases a whileBlocked dependent when its dependency is paused, via parkQueueEntry', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entry = store.enqueueTask(a.id);
        store.dequeueNext(); // a -> running, entry -> running
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { whileBlocked: true });

        store.parkQueueEntry(entry.id);

        expect(store.getTask(a.id)!.status).to.equal('blocked');
        const updatedB = store.getTask(b.id)!;
        expect(updatedB.status).to.equal('ready');
      });

      it('leaves an already-released (non-pending) dependent untouched', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entryA = store.enqueueTask(a.id);
        const b = store.createTask({ title: 'b', assignedTo: 'agent' });
        store.patchTask(b.id, { status: 'running' }); // not 'pending' anymore
        store.addTaskDependency(b.id, a.id);

        store.completeQueueEntry(entryA.id, 'done');

        expect(store.getTask(b.id)!.status).to.equal('running'); // untouched
      });

      it('releases a cron-triggered dependent onto its schedule, not into the queue', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entry = store.enqueueTask(a.id);
        const b = store.createTask({
          title: 'nightly, gated on a',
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
        store.addTaskDependency(b.id, a.id);

        store.completeQueueEntry(entry.id, 'done');

        const updatedB = store.getTask(b.id)!;
        expect(updatedB.status).to.equal('scheduled');
        expect(store.listQueue().some((q) => q.taskId === b.id)).to.equal(false);
      });
    });

    describe('dependents of a failed dependency (ADR-0081)', () => {
      // Runs a parent task to a failed Run with the given failure reason and
      // returns it with a pending dependent gated on it (requireSuccess).
      function failedParent(reason: 'out_of_steps' | 'turn_overflow' | 'other' | null) {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entry = store.enqueueTask(a.id);
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: true });
        if (reason) store.setQueueEntryFailureReason(entry.id, reason);
        store.completeQueueEntry(entry.id, 'failed');
        return { a, b };
      }

      for (const reason of ['out_of_steps', 'turn_overflow'] as const) {
        it(`leaves dependents pending when the parent's latest Run is a ${reason} Exhausted Run [unit]`, () => {
          const { b } = failedParent(reason);
          expect(store.getTask(b.id)!.status).to.equal('pending');
        });
      }

      it('still blocks dependents when the parent failed for a non-Exhausted reason [unit]', () => {
        const { b } = failedParent('other');
        const updated = store.getTask(b.id)!;
        expect(updated.status).to.equal('blocked');
        expect(updated.blockedReason).to.equal('dependency_failed');
      });

      it('still treats a cancelled parent as a Broken Dependency [unit]', () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: true });
        store.patchTask(a.id, { status: 'cancelled' });
        expect(store.hasBrokenDependency(b.id)).to.equal(true);
      });

      it('releases pending dependents once the parent succeeds on its Narrowed Retry [unit]', () => {
        const { a, b } = failedParent('out_of_steps');
        store.patchTask(a.id, { status: 'ready' });
        const retry = store.enqueueTask(a.id);

        store.completeQueueEntry(retry.id, 'done');

        expect(store.getTask(b.id)!.status).to.equal('ready');
        expect(store.listQueue().some((q) => q.taskId === b.id)).to.equal(true);
      });

      it('unblocks and releases a dependency_failed dependent when its parent later reaches done [unit]', () => {
        const { a, b } = failedParent('other');
        store.patchTask(a.id, { status: 'ready' });
        const retry = store.enqueueTask(a.id);

        store.completeQueueEntry(retry.id, 'done');

        const updated = store.getTask(b.id)!;
        expect(updated.status).to.equal('ready');
        expect(updated.blockedReason).to.equal(null);
        expect(store.listQueue().some((q) => q.taskId === b.id)).to.equal(true);
      });

      it('puts an unblocked cron-triggered dependent back on its schedule, not the queue [unit]', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entry = store.enqueueTask(a.id);
        const b = store.createTask({
          title: 'nightly, gated on a',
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
        store.addTaskDependency(b.id, a.id, { requireSuccess: true });
        store.completeQueueEntry(entry.id, 'failed');
        expect(store.getTask(b.id)!.status).to.equal('blocked');

        store.patchTask(a.id, { status: 'ready' });
        const retry = store.enqueueTask(a.id);
        store.completeQueueEntry(retry.id, 'done');

        expect(store.getTask(b.id)!.status).to.equal('scheduled');
        expect(store.listQueue().some((q) => q.taskId === b.id)).to.equal(false);
      });

      it('reverts blocked dependents to pending when the failed parent is re-queued [unit]', () => {
        const { a, b } = failedParent('other');
        store.patchTask(a.id, { status: 'ready' });

        store.enqueueTask(a.id);

        const updated = store.getTask(b.id)!;
        expect(updated.status).to.equal('pending');
        expect(updated.blockedReason).to.equal(null);
      });

      it('re-blocks the dependents when the re-queued parent fails again non-recoverably [unit]', () => {
        const { a, b } = failedParent('other');
        store.patchTask(a.id, { status: 'ready' });
        const retry = store.enqueueTask(a.id);

        store.completeQueueEntry(retry.id, 'failed');

        expect(store.getTask(b.id)!.status).to.equal('blocked');
        expect(store.getTask(b.id)!.blockedReason).to.equal('dependency_failed');
      });

      it('keeps a dependent blocked while another requireSuccess edge is still broken [unit]', () => {
        const { a, b } = failedParent('other');
        const c = store.createTask({ title: 'c' });
        store.addTaskDependency(b.id, c.id, { requireSuccess: true });
        store.patchTask(c.id, { status: 'cancelled' });
        store.patchTask(a.id, { status: 'ready' });
        const retry = store.enqueueTask(a.id);

        store.completeQueueEntry(retry.id, 'done');

        expect(store.getTask(b.id)!.status).to.equal('blocked');
        expect(store.getTask(b.id)!.blockedReason).to.equal('dependency_failed');
      });

      it('returns an unblocked dependent to pending, unreleased, while another edge is unsatisfied [unit]', () => {
        const { a, b } = failedParent('other');
        const c = store.createTask({ title: 'c' });
        store.addTaskDependency(b.id, c.id, { requireSuccess: true });
        store.patchTask(a.id, { status: 'ready' });
        const retry = store.enqueueTask(a.id);

        store.completeQueueEntry(retry.id, 'done');

        expect(store.getTask(b.id)!.status).to.equal('pending');
        expect(store.getTask(b.id)!.blockedReason).to.equal(null);
      });

      it('leaves an awaiting_children dependent alone when its dependency is released or re-queued [unit]', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        store.patchTask(a.id, { status: 'ready' });
        const entry = store.enqueueTask(a.id);
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id, { requireSuccess: true });
        store.patchTask(b.id, { status: 'blocked', blockedReason: 'awaiting_children' });

        store.completeQueueEntry(entry.id, 'done');
        store.enqueueTask(a.id);

        const updated = store.getTask(b.id)!;
        expect(updated.status).to.equal('blocked');
        expect(updated.blockedReason).to.equal('awaiting_children');
      });
    });

    describe('deletion cascade', () => {
      it('deleteTask removes dependency rows on either side', () => {
        const a = store.createTask({ title: 'a' });
        const b = store.createTask({ title: 'b' });
        store.addTaskDependency(b.id, a.id);

        store.deleteTask(a.id);

        expect(store.listDependents(a.id)).to.deep.equal([]);
        expect(store.listTaskDependencies(b.id)).to.deep.equal([]);
      });

      it('deleteWorkspace removes dependency rows between tasks in that workspace', () => {
        const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
        const a = store.createTask({ title: 'a', workspaceId: ws.id });
        const b = store.createTask({ title: 'b', workspaceId: ws.id });
        store.addTaskDependency(b.id, a.id);

        store.deleteWorkspace(ws.id);

        expect(store.listDependents(a.id)).to.deep.equal([]);
      });

      it("deleteTask does NOT remove that task's own progress entries (issue #302, by design)", () => {
        const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
        const task = store.createTask({
          title: 'a',
          workspaceId: ws.id,
          trackerType: 'github',
          trackerId: 'issue-1',
        });
        store.insertTaskProgressEntry({
          trackerType: 'github',
          trackerId: 'issue-1',
          taskId: task.id,
          taskTitle: 'a',
          workspaceId: ws.id,
          repoIdentifier: 'repo',
          startCommitSha: null,
          endCommitSha: null,
          commitShas: [],
          filesChanged: [],
          planSnapshot: null,
          outcome: 'done',
          summary: 'Did the thing.',
          completedAt: '2026-01-01T00:00:00.000Z',
        });

        store.deleteTask(task.id);

        expect(store.listTaskProgressEntries('github', 'issue-1')).to.have.length(1);
      });

      it("deleteWorkspace removes that workspace's progress entries (issue #302)", () => {
        const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
        const task = store.createTask({
          title: 'a',
          workspaceId: ws.id,
          trackerType: 'github',
          trackerId: 'issue-2',
        });
        store.insertTaskProgressEntry({
          trackerType: 'github',
          trackerId: 'issue-2',
          taskId: task.id,
          taskTitle: 'a',
          workspaceId: ws.id,
          repoIdentifier: 'repo',
          startCommitSha: null,
          endCommitSha: null,
          commitShas: [],
          filesChanged: [],
          planSnapshot: null,
          outcome: 'done',
          summary: 'Did the thing.',
          completedAt: '2026-01-01T00:00:00.000Z',
        });

        store.deleteWorkspace(ws.id);

        expect(store.listTaskProgressEntries('github', 'issue-2')).to.have.length(0);
      });
    });
  });

  describe('task progress entries (migration 42 — shared task progress record, issue #302)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-task-progress-test-'));
      const db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    function makeEntry(
      overrides: Partial<Parameters<WorkspaceStore['insertTaskProgressEntry']>[0]> = {},
    ): Parameters<WorkspaceStore['insertTaskProgressEntry']>[0] {
      return {
        trackerType: 'github',
        trackerId: 'issue-1',
        taskId: 'task-1',
        taskTitle: 'A task',
        workspaceId: 'ws-1',
        repoIdentifier: 'repo',
        startCommitSha: null,
        endCommitSha: null,
        commitShas: [],
        filesChanged: [],
        planSnapshot: null,
        outcome: 'done',
        summary: 'Did the thing.',
        completedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
      };
    }

    it('round-trips an entry, including the JSON array/object fields', () => {
      store.insertTaskProgressEntry(
        makeEntry({
          commitShas: ['abc123'],
          filesChanged: ['api/src/index.ts', 'README.md'],
          planSnapshot: [{ step: 'Write the page', done: true }],
          startCommitSha: 'def456',
          endCommitSha: 'abc123',
        }),
      );

      const entries = store.listTaskProgressEntries('github', 'issue-1');
      expect(entries).to.have.length(1);
      const { id, ...rest } = entries[0];
      expect(id).to.be.a('number');
      expect(rest).to.deep.equal({
        trackerType: 'github',
        trackerId: 'issue-1',
        taskId: 'task-1',
        taskTitle: 'A task',
        workspaceId: 'ws-1',
        repoIdentifier: 'repo',
        startCommitSha: 'def456',
        endCommitSha: 'abc123',
        commitShas: ['abc123'],
        filesChanged: ['api/src/index.ts', 'README.md'],
        planSnapshot: [{ step: 'Write the page', done: true }],
        outcome: 'done',
        summary: 'Did the thing.',
        completedAt: '2026-01-01T00:00:00.000Z',
      });
    });

    it('round-trips a null planSnapshot', () => {
      store.insertTaskProgressEntry(makeEntry({ planSnapshot: null }));
      expect(store.listTaskProgressEntries('github', 'issue-1')[0].planSnapshot).to.equal(null);
    });

    it('orders results newest first', () => {
      store.insertTaskProgressEntry(
        makeEntry({ taskId: 'task-older', completedAt: '2026-01-01T00:00:00.000Z' }),
      );
      store.insertTaskProgressEntry(
        makeEntry({ taskId: 'task-newer', completedAt: '2026-01-02T00:00:00.000Z' }),
      );

      const entries = store.listTaskProgressEntries('github', 'issue-1');
      expect(entries.map((e) => e.taskId)).to.deep.equal(['task-newer', 'task-older']);
    });

    it('excludes the given task when excludeTaskId is passed', () => {
      store.insertTaskProgressEntry(makeEntry({ taskId: 'task-self' }));
      store.insertTaskProgressEntry(makeEntry({ taskId: 'task-sibling' }));

      const entries = store.listTaskProgressEntries('github', 'issue-1', 'task-self');
      expect(entries.map((e) => e.taskId)).to.deep.equal(['task-sibling']);
    });

    it('only returns entries for the matching (trackerType, trackerId) pair', () => {
      store.insertTaskProgressEntry(makeEntry({ trackerId: 'issue-1' }));
      store.insertTaskProgressEntry(makeEntry({ trackerId: 'issue-2' }));
      store.insertTaskProgressEntry(makeEntry({ trackerType: 'linear', trackerId: 'issue-1' }));

      expect(store.listTaskProgressEntries('github', 'issue-1')).to.have.length(1);
    });

    describe('listTaskProgressEntriesForTask', () => {
      it('returns entries across every tracker a task has used, newest first', () => {
        store.insertTaskProgressEntry(
          makeEntry({
            taskId: 'task-1',
            trackerType: 'github',
            trackerId: 'issue-1',
            completedAt: '2026-01-01T00:00:00.000Z',
          }),
        );
        store.insertTaskProgressEntry(
          makeEntry({
            taskId: 'task-1',
            trackerType: 'linear',
            trackerId: 'TASK-9',
            completedAt: '2026-01-02T00:00:00.000Z',
          }),
        );

        const entries = store.listTaskProgressEntriesForTask('task-1');
        expect(entries.map((e) => e.completedAt)).to.deep.equal([
          '2026-01-02T00:00:00.000Z',
          '2026-01-01T00:00:00.000Z',
        ]);
      });

      it("excludes another task's entries", () => {
        store.insertTaskProgressEntry(makeEntry({ taskId: 'task-a' }));
        store.insertTaskProgressEntry(makeEntry({ taskId: 'task-b' }));

        expect(store.listTaskProgressEntriesForTask('task-a').map((e) => e.taskId)).to.deep.equal([
          'task-a',
        ]);
      });
    });
  });

  describe('per-run records (migration 32 — task_queue thread_id/summary/trigger_source/scheduled_for)', () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-runs-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    // Rolls the DB back to "migration 31 applied, 32 not yet" so a test can
    // seed pre-migration rows and then watch migration 32 run against them
    // on the next store construction (== the next process start).
    function rollBackMigration32(): void {
      db.exec(`
        DROP INDEX IF EXISTS idx_task_queue_task_id;
        DROP INDEX IF EXISTS idx_task_queue_thread_id;
        ALTER TABLE task_queue DROP COLUMN thread_id;
        ALTER TABLE task_queue DROP COLUMN summary;
        ALTER TABLE task_queue DROP COLUMN trigger_source;
        ALTER TABLE task_queue DROP COLUMN scheduled_for;
        DELETE FROM schema_migrations WHERE version = 32;
      `);
    }

    it('defaults a new run to trigger_source=manual with no thread, summary or scheduled time [unit]', () => {
      const task = store.createTask({ title: 't' });
      const entry = store.enqueueTask(task.id);
      expect(entry.triggerSource).to.equal('manual');
      expect(entry.threadId).to.equal(null);
      expect(entry.summary).to.equal(null);
      expect(entry.scheduledFor).to.equal(null);
    });

    it('records the trigger source and scheduled time passed to enqueueTask() [unit]', () => {
      const task = store.createTask({ title: 't' });
      const entry = store.enqueueTask(task.id, {
        triggerSource: 'schedule',
        scheduledFor: '2026-09-26T05:00:00.000Z',
      });
      expect(entry.triggerSource).to.equal('schedule');
      expect(entry.scheduledFor).to.equal('2026-09-26T05:00:00.000Z');
    });

    it('tags batch-created tasks as chat and sub-agent tasks as agent, so run history can tell them apart [unit]', () => {
      const [batch] = store.createTasks([{ title: 'from chat' }]);
      const sub = store.createSubAgentTask({
        role: 'r',
        goal: 'g',
        parentThreadId: 'parent',
        dispatchGroupId: 'grp',
      });
      expect(store.listTaskRuns(batch!.id)[0]!.triggerSource).to.equal('chat');
      expect(store.listTaskRuns(sub.id)[0]!.triggerSource).to.equal('agent');
    });

    it('persists a run thread and summary set after enqueue [unit]', () => {
      const task = store.createTask({ title: 't' });
      const entry = store.enqueueTask(task.id);
      store.setQueueEntryThread(entry.id, 'run-thread-1');
      store.setQueueEntrySummary(entry.id, 'Did the thing.');
      const reloaded = store.getQueueEntry(entry.id)!;
      expect(reloaded.threadId).to.equal('run-thread-1');
      expect(reloaded.summary).to.equal('Did the thing.');
    });

    it('lists runs newest first with stable 1-based run numbers across pages [unit]', () => {
      const task = store.createTask({ title: 't' });
      const ids = [0, 1, 2].map(() => {
        const e = store.enqueueTask(task.id);
        store.completeQueueEntry(e.id, 'done');
        return e.id;
      });

      const all = store.listTaskRuns(task.id);
      expect(all.map((r) => r.id)).to.deep.equal([...ids].reverse());
      expect(all.map((r) => r.runNumber)).to.deep.equal([3, 2, 1]);

      const secondPage = store.listTaskRuns(task.id, { limit: 1, offset: 1 });
      expect(secondPage).to.have.length(1);
      expect(secondPage[0]!.runNumber).to.equal(2);
    });

    it("does not mix another task's runs into a task's run history or numbering [unit]", () => {
      const a = store.createTask({ title: 'a' });
      const b = store.createTask({ title: 'b' });
      store.enqueueTask(a.id);
      const bRun = store.enqueueTask(b.id);
      expect(store.listTaskRuns(b.id).map((r) => r.id)).to.deep.equal([bRun.id]);
      expect(store.getTaskRun(bRun.id)!.runNumber).to.equal(1);
    });

    it('resolves a run, and its task, from the run thread [unit]', () => {
      const task = store.createTask({ title: 't' });
      store.completeQueueEntry(store.enqueueTask(task.id).id, 'done');
      const second = store.enqueueTask(task.id);
      store.setQueueEntryThread(second.id, 'run-thread-2');

      expect(store.getTaskRunByThreadId('run-thread-2')!.runNumber).to.equal(2);
      // A sub-agent completion whose parent is a task run must still find
      // the owning task, now that runs no longer share tasks.thread_id.
      expect(store.getTaskByThreadId('run-thread-2')!.id).to.equal(task.id);
    });

    it('still resolves a task from a legacy tasks.thread_id [unit]', () => {
      const task = store.createTask({ title: 't' });
      store.patchTask(task.id, { threadId: 'legacy-thread' });
      expect(store.getTaskByThreadId('legacy-thread')!.id).to.equal(task.id);
    });

    it('writes a summary when crash recovery gives up on a run [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      const entry = store.enqueueTask(task.id);
      store.dequeueNext();
      new WorkspaceStore(db); // first crash: retried
      store.dequeueNext();
      new WorkspaceStore(db); // second crash: given up
      expect(store.getQueueEntry(entry.id)!.summary).to.equal('Run failed after crash recovery.');
    });

    it('backfills open runs with the thread their checkpoint already lives in, so they resume in place [orchestration]', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      store.patchWorkspace(ws.id, { threadId: 'workspace-thread' });
      const wsTask = store.createTask({ title: 'ws task', workspaceId: ws.id });
      const inboxTask = store.createTask({ title: 'inbox task' });
      store.patchTask(inboxTask.id, { threadId: 'inbox-task-thread' });
      const doneTask = store.createTask({ title: 'finished', workspaceId: ws.id });

      const wsEntry = store.enqueueTask(wsTask.id);
      store.parkQueueEntryForHitl(wsEntry.id);
      const inboxEntry = store.enqueueTask(inboxTask.id);
      store.parkQueueEntry(inboxEntry.id);
      const doneEntry = store.enqueueTask(doneTask.id);
      store.completeQueueEntry(doneEntry.id, 'done');

      rollBackMigration32();
      const migrated = new WorkspaceStore(db);

      expect(migrated.getQueueEntry(wsEntry.id)!.threadId).to.equal('workspace-thread');
      expect(migrated.getQueueEntry(inboxEntry.id)!.threadId).to.equal('inbox-task-thread');
      expect(migrated.getQueueEntry(doneEntry.id)!.threadId).to.equal(null);
      expect(migrated.getQueueEntry(doneEntry.id)!.triggerSource).to.equal('manual');
    });
  });

  describe('cron firing and settlement (cron task triggers design §2)', () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-cron-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    function scheduledRepeatTask(overrides: Record<string, unknown> = {}) {
      const task = store.createTask({
        title: 'nightly',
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
          ...overrides,
        },
      });
      return store.patchTask(task.id, { status: 'scheduled' })!;
    }

    it('fires an idle scheduled task: queues a schedule run and records the fire time [unit]', () => {
      const task = scheduledRepeatTask();
      const entry = store.fireCronTask(task.id, '2026-09-26T00:00:00.000Z', 'schedule');

      expect(entry).to.include({
        triggerSource: 'schedule',
        scheduledFor: '2026-09-26T00:00:00.000Z',
      });
      const after = store.getTask(task.id)!;
      expect(after.status).to.equal('ready');
      expect(after.assignedTo).to.equal('agent');
      expect((after.triggerConfig as { lastFiredAt: string }).lastFiredAt).to.equal(
        '2026-09-26T00:00:00.000Z',
      );
    });

    it('skips a fire while the task is busy, so a long run is never doubled up [unit]', () => {
      const task = scheduledRepeatTask();
      store.fireCronTask(task.id, '2026-09-26T00:00:00.000Z', 'schedule');
      store.dequeueNext(); // now running

      expect(store.fireCronTask(task.id, '2026-09-27T00:00:00.000Z', 'schedule')).to.equal(null);
      expect(store.listTaskRuns(task.id)).to.have.length(1);
    });

    it('skips a fire when the schedule is turned off [unit]', () => {
      const task = scheduledRepeatTask({ enabled: false });
      expect(store.fireCronTask(task.id, '2026-09-26T00:00:00.000Z', 'schedule')).to.equal(null);
    });

    it(
      'skips a fire for a Handed-Off Run (any Hand-Off Cause) — the existing idle gate ' +
        'already covers this with no new code, since a handed-off task settles to blocked, ' +
        'not back to scheduled (ADR-0056) [unit]',
      () => {
        const task = scheduledRepeatTask();
        const entry = store.fireCronTask(task.id, '2026-09-26T00:00:00.000Z', 'schedule')!;
        store.dequeueNext();
        store.setQueueEntryHandoffReason(entry.id, 'exhaustion_cap');
        store.completeQueueEntry(entry.id, 'handed_off');

        expect(store.getTask(task.id)!.status).to.equal('blocked');
        expect(store.fireCronTask(task.id, '2026-09-27T00:00:00.000Z', 'schedule')).to.equal(null);
      },
    );

    it("settles a finished scheduled run back to 'scheduled' instead of 'done' [orchestration]", () => {
      const task = scheduledRepeatTask();
      const entry = store.fireCronTask(task.id, '2026-09-26T00:00:00.000Z', 'schedule')!;
      store.dequeueNext();
      store.completeQueueEntry(entry.id, 'done');

      expect(store.getTask(task.id)!.status).to.equal('scheduled');
      expect(store.countScheduledRuns(task.id)).to.equal(1);
    });

    it('auto-pauses after the configured number of failed scheduled runs in a row [orchestration]', () => {
      const task = scheduledRepeatTask({ maxConsecutiveFailures: 2 });
      for (const day of ['26', '27']) {
        const entry = store.fireCronTask(task.id, `2026-09-${day}T00:00:00.000Z`, 'schedule')!;
        store.dequeueNext();
        store.completeQueueEntry(entry.id, 'failed');
      }
      const after = store.getTask(task.id)!;
      expect(after.status).to.equal('pending');
      expect(after.triggerConfig).to.include({
        enabled: false,
        pausedReason: 'consecutive_failures',
      });
    });

    it('lists only idle cron tasks for the registry to arm on boot [unit]', () => {
      const scheduled = scheduledRepeatTask();
      // A distinct expression keeps this a genuinely separate task rather
      // than a Reused Task (Issue #365) — scheduledRepeatTask()'s default
      // fixture is otherwise identical to `scheduled`'s.
      const busy = scheduledRepeatTask({ expression: '0 1 * * *' });
      store.fireCronTask(busy.id, '2026-09-26T00:00:00.000Z', 'schedule');
      store.createTask({ title: 'manual' });

      expect(store.listScheduledTasks().map((t) => t.id)).to.deep.equal([scheduled.id]);
    });

    it('settles a scheduled run lost to repeated crashes as a failure, not a question for the user [orchestration]', () => {
      const task = scheduledRepeatTask();
      store.fireCronTask(task.id, '2026-09-26T00:00:00.000Z', 'schedule');
      store.dequeueNext();
      new WorkspaceStore(db); // first crash: retried
      store.dequeueNext();
      new WorkspaceStore(db); // second crash: given up

      const after = store.getTask(task.id)!;
      expect(after.status, 'the schedule keeps going').to.equal('scheduled');
      expect(after.assignedTo).to.not.equal('user');
      expect((after.triggerConfig as { consecutiveFailures: number }).consecutiveFailures).to.equal(
        1,
      );
    });

    describe('cron cohort gating', () => {
      function fireAndRunHolder() {
        const holder = scheduledRepeatTask();
        const entry = store.fireCronTask(holder.id, '2026-09-26T00:00:00.000Z', 'schedule')!;
        store.dequeueNext(); // holder -> running
        return { holder, entry };
      }

      it('openCohort/getOpenCohort round-trip, pendingOutcome null until the holder freezes it [unit]', () => {
        const { holder } = fireAndRunHolder();
        store.openCohort(holder.id, 2);

        const cohort = store.getOpenCohort(holder.id);
        expect(cohort).to.not.equal(null);
        expect(cohort!.totalCount).to.equal(2);
        expect(cohort!.settledCount).to.equal(0);
        expect(cohort!.pendingOutcome).to.equal(null);
      });

      it("holds the holder at blocked/'awaiting_children' when its own run ends with an open cohort, instead of settling it onto its schedule [orchestration]", () => {
        const { holder, entry } = fireAndRunHolder();
        store.openCohort(holder.id, 2);
        const configBefore = store.getTask(holder.id)!.triggerConfig; // post-fire (lastFiredAt set), pre-settle

        store.completeQueueEntry(entry.id, 'done');

        const after = store.getTask(holder.id)!;
        expect(after.status).to.equal('blocked');
        expect(after.blockedReason).to.equal('awaiting_children');
        expect(after.triggerConfig).to.deep.equal(configBefore); // untouched — no settleCronRun yet
        expect(store.getOpenCohort(holder.id)!.pendingOutcome).to.deep.equal({
          outcome: 'done',
          source: 'schedule',
        });
      });

      it('leaves the holder blocked after only one of two children settles [orchestration]', () => {
        const { holder, entry } = fireAndRunHolder();
        store.openCohort(holder.id, 2);
        store.completeQueueEntry(entry.id, 'done');

        const [child1] = store.createTasks([
          { title: 'child 1', cohortOf: holder.id },
          { title: 'child 2', cohortOf: holder.id },
        ]);
        const childEntry1 = store.listQueue().find((q) => q.taskId === child1!.id)!;
        store.completeQueueEntry(childEntry1.id, 'done');

        expect(store.getTask(holder.id)!.status).to.equal('blocked');
        const cohort = store.getOpenCohort(holder.id)!;
        expect(cohort.settledCount).to.equal(1);
        expect(cohort.totalCount).to.equal(2);
      });

      it('releases the holder back onto its schedule once the last child settles, any outcome counting (outcome-blind release) [orchestration]', () => {
        const { holder, entry } = fireAndRunHolder();
        store.openCohort(holder.id, 2);
        store.completeQueueEntry(entry.id, 'done');

        const [child1, child2] = store.createTasks([
          { title: 'child 1', cohortOf: holder.id },
          { title: 'child 2', cohortOf: holder.id },
        ]);
        const childEntry1 = store.listQueue().find((q) => q.taskId === child1!.id)!;
        store.completeQueueEntry(childEntry1.id, 'done');
        const childEntry2 = store.listQueue().find((q) => q.taskId === child2!.id)!;
        store.completeQueueEntry(childEntry2.id, 'failed'); // one done, one failed

        const after = store.getTask(holder.id)!;
        expect(after.status, 'resolves regardless of a failed child').to.equal('scheduled');
        expect(
          after.blockedReason,
          "clears the 'awaiting_children' parked while the cohort was open, not just the status",
        ).to.equal(null);
        expect(store.getOpenCohort(holder.id), 'cohort row is gone').to.equal(null);
        expect(store.countScheduledRuns(holder.id)).to.equal(1); // the holder's own run, live-read
      });

      it("settles a one-shot (cron_once) holder to 'done' with no stale blockedReason once its cohort releases — a one-shot has nothing left to schedule, so 'done' here is correct, not a cohort-gating bug [orchestration]", () => {
        // Matches a real @llm @local run (2026-10-12) that surfaced the
        // stale blockedReason: cron_once settles to its outcome directly
        // (settleCronRun's documented rule — a one-shot has no next
        // occurrence to compute), and applyCronSettlement's UPDATE used to
        // leave blocked_reason untouched from when the holder was parked.
        const holder = store.createTask({
          title: 'one-shot orchestrator',
          triggerType: 'cron_once',
          triggerConfig: {
            fireAt: '2026-09-26T00:00:00.000Z',
            timezone: 'UTC',
            enabled: true,
            enabledAt: '2026-01-01T00:00:00.000Z',
            lastFiredAt: null,
          },
        });
        store.patchTask(holder.id, { status: 'scheduled' });
        const entry = store.fireCronTask(holder.id, '2026-09-26T00:00:00.000Z', 'schedule')!;
        store.dequeueNext(); // holder -> running
        store.openCohort(holder.id, 1);
        store.completeQueueEntry(entry.id, 'done');
        expect(store.getTask(holder.id)!.status, 'parked while its cohort is open').to.equal(
          'blocked',
        );

        const [child] = store.createTasks([{ title: 'only child', cohortOf: holder.id }]);
        const childEntry = store.listQueue().find((q) => q.taskId === child!.id)!;
        store.completeQueueEntry(childEntry.id, 'done');

        const after = store.getTask(holder.id)!;
        expect(
          after.status,
          "a one-shot has nothing left to schedule — 'done' is correct",
        ).to.equal('done');
        expect(after.blockedReason, 'not left over from the parked state').to.equal(null);
      });

      it("skips a fire while the holder is blocked/'awaiting_children' — the existing idle gate covers this with no new code [unit]", () => {
        const { holder, entry } = fireAndRunHolder();
        store.openCohort(holder.id, 2);
        store.completeQueueEntry(entry.id, 'done');
        expect(store.getTask(holder.id)!.status).to.equal('blocked');

        expect(store.fireCronTask(holder.id, '2026-09-27T00:00:00.000Z', 'schedule')).to.equal(
          null,
        );
        expect(store.listTaskRuns(holder.id)).to.have.length(1);
      });
    });
  });

  describe('task cohorts (migration 38 — task_cohorts table, tasks.cohort_of column)', () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-cohort-migration-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    // Rolls the DB back to "migration 37 applied, 38 not yet" so a test can
    // seed pre-migration rows and then watch migration 38 run against them
    // on the next store construction (== the next process start).
    function rollBackMigration38(): void {
      db.exec(`
        DROP INDEX IF EXISTS idx_tasks_cohort_of;
        ALTER TABLE tasks DROP COLUMN cohort_of;
        DROP TABLE IF EXISTS task_cohorts;
        DELETE FROM schema_migrations WHERE version = 38;
      `);
    }

    it('applies cleanly to a pre-38 database — a fresh task reads cohortOf as null [unit]', () => {
      const task = store.createTask({ title: 't' });
      expect(task.cohortOf).to.equal(null);

      rollBackMigration38();
      const migrated = new WorkspaceStore(db);

      const reloaded = migrated.createTask({ title: 'after migration' });
      expect(reloaded.cohortOf).to.equal(null);
      expect(migrated.getOpenCohort(reloaded.id)).to.equal(null);
    });
  });

  describe('Kanban board v2 queue primitives (dequeueTask / reorderQueue / batch readers)', () => {
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-board-test-'));
      store = new WorkspaceStore(openDatabase(join(dir, 'test.db')));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    function queued(title: string, workspaceId: string | null = null) {
      const task = store.createTask({ title, workspaceId, assignedTo: 'agent' });
      store.patchTask(task.id, { status: 'ready' });
      store.enqueueTask(task.id);
      return task;
    }

    function pendingOrder(): string[] {
      return store
        .listQueue()
        .filter((e) => e.status === 'pending')
        .map((e) => store.getTask(e.taskId)!.title);
    }

    it('dequeueTask returns a queued task to pending without leaving a phantom run in history [unit]', () => {
      const task = queued('t');

      expect(store.dequeueTask(task.id)).to.equal(true);

      expect(store.getTask(task.id)!.status).to.equal('pending');
      expect(store.listQueue(), 'no active queue row remains').to.have.length(0);
      expect(
        store.listTaskRuns(task.id),
        'a run that never started must not appear as a cancelled run',
      ).to.have.length(0);
    });

    it('dequeueTask refuses a running task, which must be paused or cancelled instead [unit]', () => {
      const task = queued('t');
      store.dequeueNext();

      expect(store.dequeueTask(task.id)).to.equal(false);
      expect(store.getTask(task.id)!.status).to.equal('running');
    });

    it('reorderQueue moves a task within its own workspace [unit]', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      queued('a', ws.id);
      queued('b', ws.id);
      const c = queued('c', ws.id);

      expect(store.reorderQueue(c.id, 0)).to.equal(true);

      expect(pendingOrder()).to.deep.equal(['c', 'a', 'b']);
    });

    it('reorderQueue leaves other scopes at their exact global positions [unit]', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      queued('w1', ws.id);
      queued('inbox1');
      const w2 = queued('w2', ws.id);
      queued('inbox2');

      store.reorderQueue(w2.id, 0);

      expect(
        pendingOrder(),
        'Inbox rows keep their slots; only the workspace rows swap among theirs',
      ).to.deep.equal(['w2', 'inbox1', 'w1', 'inbox2']);
    });

    it('reorderQueue never moves the running row [unit]', () => {
      const ws = store.createWorkspace({ name: 'W', location: '/tmp/w' });
      const running = queued('running', ws.id);
      queued('a', ws.id);
      const b = queued('b', ws.id);
      store.dequeueNext();

      store.reorderQueue(b.id, 0);

      const order = store.listQueue().map((e) => store.getTask(e.taskId)!.title);
      expect(order[0]).to.equal('running');
      expect(store.getTask(running.id)!.status).to.equal('running');
      expect(pendingOrder()).to.deep.equal(['b', 'a']);
    });

    it('reorderQueue clamps an out-of-range index to the end [unit]', () => {
      const a = queued('a');
      queued('b');

      store.reorderQueue(a.id, 99);

      expect(pendingOrder()).to.deep.equal(['b', 'a']);
    });

    it('failedRunStreaks counts only the trailing failures and reports the newest summary [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      const settle = (outcome: 'done' | 'failed', summary: string) => {
        const entry = store.enqueueTask(task.id);
        store.setQueueEntrySummary(entry.id, summary);
        store.completeQueueEntry(entry.id, outcome);
      };
      settle('failed', 'first failure');
      settle('done', 'ok');
      settle('failed', 'second failure');
      settle('failed', 'third failure');

      const streak = store.failedRunStreaks([task.id]).get(task.id);

      expect(streak, 'the failure before the success does not count').to.deep.equal({
        attempts: 2,
        lastSummary: 'third failure',
      });
    });

    it('failedRunStreaks omits a task whose latest run succeeded [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      const failed = store.enqueueTask(task.id);
      store.completeQueueEntry(failed.id, 'failed');
      const ok = store.enqueueTask(task.id);
      store.completeQueueEntry(ok.id, 'done');

      expect(store.failedRunStreaks([task.id]).has(task.id)).to.equal(false);
    });

    it('failedRunStreaks treats a handed_off run as ending the streak without counting it (issue #364) [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      const firstFailure = store.enqueueTask(task.id);
      store.completeQueueEntry(firstFailure.id, 'failed');
      const secondFailure = store.enqueueTask(task.id);
      store.completeQueueEntry(secondFailure.id, 'failed');
      const handedOff = store.enqueueTask(task.id);
      store.completeQueueEntry(handedOff.id, 'handed_off');

      expect(store.failedRunStreaks([task.id]).has(task.id)).to.equal(false);
    });

    it('handedOffRunCounts counts handed_off runs per task and reports the newest summary (issue #364) [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      const settle = (summary: string) => {
        const entry = store.enqueueTask(task.id);
        store.setQueueEntrySummary(entry.id, summary);
        store.completeQueueEntry(entry.id, 'handed_off');
      };
      settle('first handoff');
      settle('second handoff');

      const summary = store.handedOffRunCounts([task.id]).get(task.id);

      expect(summary).to.deep.equal({ count: 2, lastSummary: 'second handoff' });
    });

    it('handedOffRunCounts omits a task with no handed_off runs (issue #364) [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      const entry = store.enqueueTask(task.id);
      store.completeQueueEntry(entry.id, 'done');

      expect(store.handedOffRunCounts([task.id]).has(task.id)).to.equal(false);
    });

    describe('taskCompletionStats', () => {
      it('returns null averages/rates and zero counts when there is no data [unit]', () => {
        expect(store.taskCompletionStats()).to.deep.equal({
          avgRunsToComplete: null,
          completedTaskCount: 0,
          nonCompletionRate: null,
          terminalTaskCount: 0,
        });
      });

      it('averages run count only across tasks that reached done, excluding in-progress tasks [unit]', () => {
        const twoRunTask = store.createTask({ title: 'two runs', assignedTo: 'agent' });
        store.completeQueueEntry(store.enqueueTask(twoRunTask.id).id, 'failed');
        store.completeQueueEntry(store.enqueueTask(twoRunTask.id).id, 'done');

        const oneRunTask = store.createTask({ title: 'one run', assignedTo: 'agent' });
        store.completeQueueEntry(store.enqueueTask(oneRunTask.id).id, 'done');

        // Still in progress — must not drag the average down toward its
        // current (not yet final) run count.
        const inProgressTask = store.createTask({ title: 'in progress', assignedTo: 'agent' });
        store.enqueueTask(inProgressTask.id);

        const stats = store.taskCompletionStats();
        expect(stats.completedTaskCount).to.equal(2);
        expect(stats.avgRunsToComplete).to.equal(1.5);
      });

      it('computes the non-completion rate from failed+cancelled over every terminal task [unit]', () => {
        const done = store.createTask({ title: 'done', assignedTo: 'agent' });
        store.completeQueueEntry(store.enqueueTask(done.id).id, 'done');

        const failed = store.createTask({ title: 'failed', assignedTo: 'agent' });
        store.completeQueueEntry(store.enqueueTask(failed.id).id, 'failed');

        const cancelled = store.createTask({ title: 'cancelled', assignedTo: 'agent' });
        store.completeQueueEntry(store.enqueueTask(cancelled.id).id, 'cancelled');

        // Still in progress — must not count toward the terminal denominator.
        const inProgressTask = store.createTask({ title: 'in progress', assignedTo: 'agent' });
        store.enqueueTask(inProgressTask.id);

        const stats = store.taskCompletionStats();
        expect(stats.terminalTaskCount).to.equal(3);
        expect(stats.nonCompletionRate).to.be.closeTo(2 / 3, 0.0001);
      });

      it('a handed_off run never reaches done or a terminal task status, so it counts toward neither [unit]', () => {
        const task = store.createTask({ title: 'handed off', assignedTo: 'agent' });
        store.completeQueueEntry(store.enqueueTask(task.id).id, 'handed_off');

        const stats = store.taskCompletionStats();
        expect(stats.completedTaskCount).to.equal(0);
        expect(stats.terminalTaskCount).to.equal(0);
      });
    });

    describe('exhaustionStreaks (ADR-0056)', () => {
      const settleExhausted = (
        task: { id: string },
        failureReason: 'out_of_steps' | 'turn_overflow',
        scope: { title: string; description?: string | null },
      ) => {
        const entry = store.enqueueTask(task.id);
        store.setQueueEntryScopeSnapshot(entry.id, scope.title, scope.description ?? null);
        store.setQueueEntryFailureReason(entry.id, failureReason);
        store.completeQueueEntry(entry.id, 'failed');
        return entry;
      };

      it('is absent for a task with no failures [unit]', () => {
        const task = store.createTask({ title: 't', assignedTo: 'agent' });
        const entry = store.enqueueTask(task.id);
        store.completeQueueEntry(entry.id, 'done');

        expect(store.exhaustionStreaks([task.id]).has(task.id)).to.equal(false);
      });

      it('is length 1 for a single Exhausted Run [unit]', () => {
        const task = store.createTask({ title: 'Fix the flaky test', assignedTo: 'agent' });
        settleExhausted(task, 'out_of_steps', { title: 'Fix the flaky test' });

        const streak = store.exhaustionStreaks([task.id]).get(task.id);

        expect(streak).to.deep.equal({
          length: 1,
          scopeTitle: 'Fix the flaky test',
          scopeDescription: null,
        });
      });

      it('breaks the streak at a non-Exhausted failure [unit]', () => {
        const task = store.createTask({ title: 't', assignedTo: 'agent' });
        const other = store.enqueueTask(task.id);
        store.setQueueEntryFailureReason(other.id, 'other');
        store.completeQueueEntry(other.id, 'failed');
        settleExhausted(task, 'out_of_steps', { title: 't' });

        expect(store.exhaustionStreaks([task.id]).get(task.id)?.length).to.equal(1);
      });

      it('breaks the streak when scope changes between two Exhausted Runs [unit]', () => {
        const task = store.createTask({ title: 't', assignedTo: 'agent' });
        settleExhausted(task, 'out_of_steps', { title: 'Original scope' });
        settleExhausted(task, 'out_of_steps', { title: 'Narrowed scope' });

        expect(store.exhaustionStreaks([task.id]).get(task.id)).to.deep.equal({
          length: 1,
          scopeTitle: 'Narrowed scope',
          scopeDescription: null,
        });
      });

      it('counts consecutive Exhausted Runs with unchanged scope [unit]', () => {
        const task = store.createTask({ title: 'Same scope', assignedTo: 'agent' });
        settleExhausted(task, 'out_of_steps', { title: 'Same scope' });
        settleExhausted(task, 'turn_overflow', { title: 'Same scope' });

        expect(store.exhaustionStreaks([task.id]).get(task.id)?.length).to.equal(2);
      });

      it('breaks the streak at a done or handed_off run [unit]', () => {
        const task = store.createTask({ title: 't', assignedTo: 'agent' });
        settleExhausted(task, 'out_of_steps', { title: 't' });
        const handedOff = store.enqueueTask(task.id);
        store.completeQueueEntry(handedOff.id, 'handed_off');

        expect(store.exhaustionStreaks([task.id]).has(task.id)).to.equal(false);
      });

      it('keeps multiple tasks independent in one batched call [unit]', () => {
        const a = store.createTask({ title: 'a', assignedTo: 'agent' });
        const b = store.createTask({ title: 'b', assignedTo: 'agent' });
        settleExhausted(a, 'out_of_steps', { title: 'a' });

        const streaks = store.exhaustionStreaks([a.id, b.id]);

        expect(streaks.get(a.id)?.length).to.equal(1);
        expect(streaks.has(b.id)).to.equal(false);
      });
    });

    describe('latestHandoffs (ADR-0056, ADR-0057)', () => {
      it('is present with the Hand-Off Cause and Scope Snapshot for a currently handed-off task [unit]', () => {
        const task = store.createTask({ title: 'Fix the flaky test', assignedTo: 'agent' });
        const entry = store.enqueueTask(task.id);
        store.setQueueEntryScopeSnapshot(entry.id, 'Fix the flaky test', null);
        store.setQueueEntryHandoffReason(entry.id, 'exhaustion_cap');
        store.completeQueueEntry(entry.id, 'handed_off');

        expect(store.latestHandoffs([task.id]).get(task.id)).to.deep.equal({
          reason: 'exhaustion_cap',
          scopeTitle: 'Fix the flaky test',
          scopeDescription: null,
        });
      });

      it('is absent once a handed-off task has been resumed and re-run [unit]', () => {
        const task = store.createTask({ title: 't', assignedTo: 'agent' });
        const handedOff = store.enqueueTask(task.id);
        store.setQueueEntryHandoffReason(handedOff.id, 'agent_requested');
        store.completeQueueEntry(handedOff.id, 'handed_off');
        const rerun = store.enqueueTask(task.id);
        store.completeQueueEntry(rerun.id, 'done');

        expect(store.latestHandoffs([task.id]).has(task.id)).to.equal(false);
      });

      it('is absent for a task with no handed_off runs [unit]', () => {
        const task = store.createTask({ title: 't', assignedTo: 'agent' });
        const entry = store.enqueueTask(task.id);
        store.completeQueueEntry(entry.id, 'done');

        expect(store.latestHandoffs([task.id]).has(task.id)).to.equal(false);
      });
    });

    it('completeQueueEntry(id, "handed_off") settles the task to blocked, not the run outcome itself (issue #364) [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'agent' });
      store.patchTask(task.id, { status: 'ready' });
      const entry = store.enqueueTask(task.id);

      store.completeQueueEntry(entry.id, 'handed_off');

      expect(store.getTask(task.id)!.status).to.equal('blocked');
      expect(store.getTaskRun(entry.id)!.status).to.equal('handed_off');
    });

    it('listDependencyEdgesForTasks returns each edge with its target and satisfaction [unit]', () => {
      const target = store.createTask({ title: 'Deploy', trackerId: 'INF-12' });
      const waiting = store.createTask({ title: 'Route' });
      store.addTaskDependency(waiting.id, target.id);

      const edges = store.listDependencyEdgesForTasks([waiting.id, target.id]);

      expect(edges.has(target.id), 'tasks without edges are absent').to.equal(false);
      const [edge] = edges.get(waiting.id)!;
      expect(edge.target).to.deep.equal({
        id: target.id,
        title: 'Deploy',
        trackerId: 'INF-12',
        status: 'pending',
      });
      expect(edge.satisfied).to.equal(false);

      store.patchTask(target.id, { status: 'done' });
      expect(
        store.listDependencyEdgesForTasks([waiting.id]).get(waiting.id)![0].satisfied,
      ).to.equal(true);
    });

    it("listDependencyEdgesForTasks also withholds satisfied for a whileBlocked edge whose target is blocked/'awaiting_children' [unit]", () => {
      const target = store.createTask({ title: 'Orchestrator' });
      const waiting = store.createTask({ title: 'Route' });
      store.addTaskDependency(waiting.id, target.id, { whileBlocked: true });

      store.patchTask(target.id, { status: 'blocked', blockedReason: 'awaiting_children' });
      expect(
        store.listDependencyEdgesForTasks([waiting.id]).get(waiting.id)![0].satisfied,
      ).to.equal(false);

      store.patchTask(target.id, { status: 'blocked', blockedReason: null });
      expect(
        store.listDependencyEdgesForTasks([waiting.id]).get(waiting.id)![0].satisfied,
      ).to.equal(true);
    });
  });

  // The Assignee Label service subscribes here; every path that changes who
  // a task is assigned to, or what tracker item it's linked to, must notify.
  describe('onTaskTrackerAssignmentChanged()', () => {
    let store: WorkspaceStore;
    let dir: string;
    let changes: TaskTrackerAssignmentChange[];

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-assignment-test-'));
      store = new WorkspaceStore(openDatabase(join(dir, 'test.db')));
      changes = [];
      store.onTaskTrackerAssignmentChanged((c) => changes.push(c));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('notifies on create with a null before, carrying the new link and assignee [unit]', () => {
      const task = store.createTask({
        title: 't',
        assignedTo: 'user',
        trackerType: 'todoist',
        trackerId: 'abc',
      });
      expect(changes).to.deep.equal([
        {
          taskId: task.id,
          before: null,
          after: { assignedTo: 'user', trackerType: 'todoist', trackerId: 'abc' },
        },
      ]);
    });

    it('notifies with before/after when a task is reassigned [unit]', () => {
      const task = store.createTask({
        title: 't',
        assignedTo: 'user',
        trackerType: 'todoist',
        trackerId: 'abc',
      });
      changes = [];
      store.patchTask(task.id, { assignedTo: 'agent' });
      expect(changes).to.have.length(1);
      expect(changes[0]!.before?.assignedTo).to.equal('user');
      expect(changes[0]!.after.assignedTo).to.equal('agent');
    });

    it('notifies when a link is added, moved or removed [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'user' });
      changes = [];
      store.patchTask(task.id, { trackerType: 'todoist', trackerId: 'a' });
      store.patchTask(task.id, { trackerId: 'b' });
      store.patchTask(task.id, { trackerId: null });
      expect(changes.map((c) => [c.before?.trackerId, c.after.trackerId])).to.deep.equal([
        [null, 'a'],
        ['a', 'b'],
        ['b', null],
      ]);
    });

    it('stays silent for a patch that does not touch assignee or link [unit]', () => {
      const task = store.createTask({ title: 't', assignedTo: 'user' });
      changes = [];
      store.patchTask(task.id, { title: 'renamed', description: 'x' });
      expect(changes).to.have.length(0);
    });

    it('stays silent when an assignment field is re-sent with its current value, as the drawer save does [unit]', () => {
      const task = store.createTask({
        title: 't',
        assignedTo: 'user',
        trackerType: 'todoist',
        trackerId: 'a',
      });
      changes = [];
      store.patchTask(task.id, { assignedTo: 'user', trackerType: 'todoist', trackerId: 'a' });
      expect(changes).to.have.length(0);
    });

    it("notifies when a running agent task is parked for a HITL answer and becomes the user's [unit]", () => {
      const task = store.createTask({
        title: 't',
        assignedTo: 'agent',
        trackerType: 'todoist',
        trackerId: 'a',
      });
      const entry = store.enqueueTask(task.id);
      changes = [];
      store.parkQueueEntryForHitl(entry.id);
      expect(changes).to.have.length(1);
      expect(changes[0]!.before?.assignedTo).to.equal('agent');
      expect(changes[0]!.after.assignedTo).to.equal('user');
    });

    it('does not notify when a scheduled-task create is deduplicated onto an existing task [unit]', () => {
      const config = {
        fireAt: '2026-11-06T13:05:00.000Z',
        timezone: 'UTC',
        enabled: true,
        enabledAt: '2026-11-06T12:00:00.000Z',
        lastFiredAt: null,
      };
      store.createTask({ title: 'once', triggerType: 'cron_once', triggerConfig: config });
      changes = [];
      const second = store.createTask({
        title: 'once',
        triggerType: 'cron_once',
        triggerConfig: config,
      });
      expect(second.reused).to.equal(true);
      expect(changes).to.have.length(0);
    });

    it('still completes the write when a listener throws [unit]', () => {
      store.onTaskTrackerAssignmentChanged(() => {
        throw new Error('listener boom');
      });
      const task = store.createTask({ title: 't', assignedTo: 'user' });
      const patched = store.patchTask(task.id, { assignedTo: 'agent' });
      expect(patched?.assignedTo, 'a throwing listener must not fail the patch').to.equal('agent');
    });

    it('stops notifying a listener after it unsubscribes [unit]', () => {
      const seen: TaskTrackerAssignmentChange[] = [];
      const unsubscribe = store.onTaskTrackerAssignmentChanged((c) => seen.push(c));
      unsubscribe();
      store.createTask({ title: 't', assignedTo: 'user' });
      expect(seen).to.have.length(0);
    });
  });

  describe('Sub-Agent Task vs Placement Review Task (origin=agent without a dispatching parent)', () => {
    let db: ReturnType<typeof openDatabase>;
    let store: WorkspaceStore;
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'workspace-store-test-'));
      db = openDatabase(join(dir, 'test.db'));
      store = new WorkspaceStore(db);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    // Mirrors after-agent.ts's createPlacementReviewTask: origin='agent', no
    // role, no parent thread.
    function enqueuePlacementTask(title = 'Wiki placement: x'): string {
      const task = store.createTask({ title, assignedTo: 'agent', origin: 'agent' });
      store.patchTask(task.id, { status: 'ready', assignedTo: 'agent' });
      store.enqueueTask(task.id, { triggerSource: 'agent' });
      return task.id;
    }

    function enqueueSubAgentTask(): string {
      return store.createSubAgentTask({
        role: 'researcher',
        goal: 'Find something',
        parentThreadId: 'parent-1',
        dispatchGroupId: 'group-1',
      }).id;
    }

    describe('isSubAgentTask()', () => {
      it('is true for origin=agent with a dispatching parent thread [unit]', () => {
        expect(isSubAgentTask({ origin: 'agent', parentThreadId: 'parent-1' })).to.equal(true);
      });

      it('is false for origin=agent without a parent — a Placement Review Task is not a sub-agent [unit]', () => {
        expect(isSubAgentTask({ origin: 'agent', parentThreadId: null })).to.equal(false);
      });

      it('is false for a user-origin task [unit]', () => {
        expect(isSubAgentTask({ origin: 'user', parentThreadId: null })).to.equal(false);
      });
    });

    describe('subAgentTaskSql()', () => {
      it('agrees with isSubAgentTask() for every origin/parent combination [unit]', () => {
        const rows = [
          { origin: 'agent', parent: 'p' },
          { origin: 'agent', parent: null },
          { origin: 'user', parent: 'p' },
          { origin: 'user', parent: null },
        ] as const;
        for (const r of rows) {
          const got = db
            .prepare(
              `SELECT ${subAgentTaskSql('t')} AS v FROM (SELECT ? AS origin, ? AS parent_thread_id) t`,
            )
            .get(r.origin, r.parent) as { v: number };
          expect(got.v === 1, `origin=${r.origin} parent=${String(r.parent)}`).to.equal(
            isSubAgentTask({ origin: r.origin, parentThreadId: r.parent }),
          );
        }
      });
    });

    it('lists a placement task but hides a real sub-agent task [unit]', () => {
      const placementId = enqueuePlacementTask();
      const subAgentId = enqueueSubAgentTask();

      const ids = store.listTasks().map((t) => t.id);

      expect(ids).to.include(placementId);
      expect(ids).to.not.include(subAgentId);
    });

    it('lets a placement task occupy its scope, so the next global task waits behind it [unit]', () => {
      enqueuePlacementTask();
      const followUp = store.createTask({ title: 'follow-up', assignedTo: 'agent' });
      store.patchTask(followUp.id, { status: 'ready' });
      store.enqueueTask(followUp.id);

      const first = store.dequeueNext()!;
      const second = store.dequeueNext();

      expect(first.task.title).to.equal('Wiki placement: x');
      expect(second, 'the inbox scope is occupied by the running placement task').to.equal(null);
      expect(store.getRunningEntry('inbox')?.task.title).to.equal('Wiki placement: x');
    });

    it('does not let a real sub-agent task occupy its scope [unit]', () => {
      enqueueSubAgentTask();
      const ordinary = store.createTask({ title: 'ordinary', assignedTo: 'agent' });
      store.patchTask(ordinary.id, { status: 'ready' });
      store.enqueueTask(ordinary.id);

      const first = store.dequeueNext()!;
      const second = store.dequeueNext();

      expect(first.task.origin).to.equal('agent');
      expect(second?.task.title).to.equal('ordinary');
      expect(store.getRunningEntry('inbox')?.task.title).to.equal('ordinary');
    });

    it('escalates a stuck placement run to the user instead of failing it for a parent [unit]', () => {
      const taskId = enqueuePlacementTask();
      store.dequeueNext();
      const afterFirstCrash = new WorkspaceStore(db);
      afterFirstCrash.dequeueNext();

      const afterSecondCrash = new WorkspaceStore(db);

      const task = afterSecondCrash.getTask(taskId)!;
      expect(task.status).to.equal('waiting_on_user');
      expect(task.assignedTo).to.equal('user');
      expect(afterSecondCrash.drainPendingSubAgentCrashNotifications()).to.have.length(0);
    });

    it('still fails a stuck real sub-agent run and queues a crash notification for its parent [unit]', () => {
      const taskId = enqueueSubAgentTask();
      store.dequeueNext();
      const afterFirstCrash = new WorkspaceStore(db);
      afterFirstCrash.dequeueNext();

      const afterSecondCrash = new WorkspaceStore(db);

      expect(afterSecondCrash.getTask(taskId)!.status).to.equal('failed');
      expect(afterSecondCrash.drainPendingSubAgentCrashNotifications()).to.have.length(1);
    });
  });
});
