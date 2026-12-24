import { BaseStore, type DbMigration, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import { logger } from '../config/logger.js';
import {
  CONTINUE_CHOICE,
  STOP_AND_SUMMARIZE_CHOICE,
  LOOP_GUARD_ESCALATION_KINDS,
} from '../agents/loop-guard-choices.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// 'task' is a global (no-workspace) automated task's own dedicated thread —
// minted lazily on its first run (task-execution.ts). Kept out of 'chat' so
// it never shows up in the main chat sidebar (which filters on type:'chat').
// 'curation' is a Curation Run's thread: a read-only record nothing can post to.
export type ThreadType = 'chat' | 'wiki' | 'workspace-chat' | 'task' | 'curation';

export interface ThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  forkedFromThreadId: string | null;
  forkedFromSeq: number | null;
  type: ThreadType;
  provider: string | null;
  model: string | null;
  // NULL = this thread has never customized its tool selection — its
  // effective tool set tracks global defaults live. Non-null = the
  // thread_tools table (tool-settings-store.ts) holds an explicit snapshot
  // for this thread, even if that snapshot is empty. See
  // docs/superpowers/specs/2026-09-12-tool-management-ui-design.md §3.
  toolsCustomizedAt: string | null;
  // Non-null = this thread was archived at the given timestamp: hidden from
  // the sidebar and read-only (chat/retry/fork/hitl-answer all reject with
  // 409). NULL = active. See GLOSSARY.md "Archived Thread".
  archivedAt: string | null;
  // The Wiki Domain id this thread is currently mechanically oriented to
  // (see GLOSSARY.md "Wiki Orientation"), or NULL. Set/cleared only via the
  // chat-input "Orient to wiki" menu (setActiveWikiId below) — the agent's
  // own self-triggered wiki_orient tool calls never touch this field.
  activeWikiId: string | null;
}

export interface ThreadMessageRecord {
  id: string;
  threadId: string;
  seq: number;
  kind: string;
  status: string | null;
  retryOf: string | null;
  checkpointId: string | null;
  payload: unknown;
  provider: string | null;
  model: string | null;
  createdAt: string;
  updatedAt: string;
  // Only set by getThreadMessages()/getThread(), which see the whole
  // thread and can tell whether some other row's retryOf points back at
  // this one. true means a failed (status: 'error') assistant row has
  // since been retried — undefined from a single-row lookup like
  // getMessage(), which has no such context.
  superseded?: boolean;
}

export interface ThreadDetail extends ThreadSummary {
  messages: ThreadMessageRecord[];
}

export interface NewThreadMessageInput {
  id: string;
  kind: string;
  status?: string | null;
  retryOf?: string | null;
  checkpointId?: string | null;
  payload: unknown;
  provider?: string | null;
  model?: string | null;
}

export interface UpdateThreadMessageInput {
  status?: string;
  checkpointId?: string;
  payload?: unknown;
}

interface RawThreadRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  forked_from_thread_id: string | null;
  forked_from_seq: number | null;
  type: ThreadType;
  provider: string | null;
  model: string | null;
  tools_customized_at: string | null;
  archived_at: string | null;
  active_wiki_id: string | null;
}

interface RawMessageRow {
  id: string;
  thread_id: string;
  seq: number;
  kind: string;
  status: string | null;
  retry_of: string | null;
  checkpoint_id: string | null;
  payload: string;
  provider: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Row <-> record mapping
// ---------------------------------------------------------------------------

function mapThreadRow(row: RawThreadRow): ThreadSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    forkedFromThreadId: row.forked_from_thread_id,
    forkedFromSeq: row.forked_from_seq,
    type: row.type,
    provider: row.provider,
    model: row.model,
    toolsCustomizedAt: row.tools_customized_at,
    archivedAt: row.archived_at,
    activeWikiId: row.active_wiki_id,
  };
}

function mapMessageRow(row: RawMessageRow): ThreadMessageRecord {
  return {
    id: row.id,
    threadId: row.thread_id,
    seq: row.seq,
    kind: row.kind,
    status: row.status,
    retryOf: row.retry_of,
    checkpointId: row.checkpoint_id,
    payload: JSON.parse(row.payload) as unknown,
    provider: row.provider,
    model: row.model,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---------------------------------------------------------------------------
// DDL migrations
// ---------------------------------------------------------------------------

// Version numbers must be unique across ALL stores sharing this database.
// 1=observability, 2=cost-store, 3=evaluations, 4=threads, 5=observability,
// 6=evaluations (judge_calibrations), 7=observability, 8=evaluations,
// 9=(free), 10-12=threads (type column), 13-16=threads (provider/model columns),
// 17=shell_audit_log (workspace-store.ts). Versions 18-27 are claimed by
// WorkspaceStore (see workspace-store.ts's own comment for the breakdown).
// 28=ToolSettingsStore (tool_settings/thread_tools tables, tool-settings-store.ts).
// 29=threads (tools_customized_at column, for Per-Thread/Global Tool
// Management — issue #171).
// 30=ToolSettingsStore (drops tool_settings.enabled/default_include —
// moved to config.yaml, tool-settings-store.ts).
// 31-32=WorkspaceStore, 33=observability.
// 34=threads (thread_wakeups table for timed agent wake-ups — issue #191,
// read/written by wakeup-store.ts; created here so its FK to threads and
// ON DELETE CASCADE live beside the threads table itself).
// 35=api-key-store.ts. 36/38/40/41/42=WorkspaceStore. 37/39=evaluations
// (lib/evaluations/src/store.ts).
// 43=threads (archived_at column — thread archiving, see
// docs/superpowers/specs/2026-10-20-thread-archiving-sidebar-retention-design.md).
// 44-46=WorkspaceStore. 47=threads (active_wiki_id column — mechanical wiki
// orientation, see
// docs/superpowers/specs/2026-11-16-chat-wiki-orientation-menu-design.md).
// 48=observability. 49-51=user evaluations (on an unmerged branch). 52=CurationStore.
// Check every store's MIGRATIONS array before adding a new one here — a
// colliding version silently no-ops instead of erroring (BaseStore.runMigrations
// skips any version already recorded).
const MIGRATIONS: DbMigration[] = [
  {
    version: 4,
    sql: `
      CREATE TABLE IF NOT EXISTS threads (
        id                     TEXT PRIMARY KEY,
        title                  TEXT NOT NULL,
        created_at             TEXT NOT NULL,
        updated_at             TEXT NOT NULL,
        forked_from_thread_id  TEXT,
        forked_from_seq        INTEGER
      );

      CREATE TABLE IF NOT EXISTS thread_messages (
        id             TEXT NOT NULL,
        thread_id      TEXT NOT NULL REFERENCES threads(id),
        seq            INTEGER NOT NULL,
        kind           TEXT NOT NULL,
        status         TEXT,
        retry_of       TEXT,
        checkpoint_id  TEXT,
        payload        TEXT NOT NULL,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        PRIMARY KEY (thread_id, id)
      );

      CREATE INDEX IF NOT EXISTS idx_thread_messages_thread ON thread_messages(thread_id, seq);
    `,
  },
  {
    version: 10,
    // Step 1: add nullable column so existing rows don't violate a NOT NULL constraint.
    sql: `ALTER TABLE threads ADD COLUMN type TEXT`,
  },
  {
    version: 11,
    // Step 2: back-fill all pre-existing rows as 'chat' threads.
    sql: `UPDATE threads SET type = 'chat' WHERE type IS NULL`,
  },
  {
    version: 12,
    // Step 3: recreate the table with NOT NULL enforced (SQLite doesn't support
    // adding a NOT NULL constraint to an existing column via ALTER TABLE).
    sql: `
      CREATE TABLE threads_new (
        id                     TEXT PRIMARY KEY,
        title                  TEXT NOT NULL,
        created_at             TEXT NOT NULL,
        updated_at             TEXT NOT NULL,
        forked_from_thread_id  TEXT,
        forked_from_seq        INTEGER,
        type                   TEXT NOT NULL DEFAULT 'chat'
      );
      INSERT INTO threads_new SELECT id, title, created_at, updated_at, forked_from_thread_id, forked_from_seq, type FROM threads;
      DROP TABLE threads;
      ALTER TABLE threads_new RENAME TO threads;
    `,
  },
  {
    version: 13,
    sql: `ALTER TABLE threads ADD COLUMN provider TEXT`,
  },
  {
    version: 14,
    sql: `ALTER TABLE threads ADD COLUMN model TEXT`,
  },
  {
    version: 15,
    sql: `ALTER TABLE thread_messages ADD COLUMN provider TEXT`,
  },
  {
    version: 16,
    sql: `ALTER TABLE thread_messages ADD COLUMN model TEXT`,
  },
  {
    version: 29,
    // Nullable, no backfill needed — NULL means "this thread has never been
    // customized, use global tool defaults" (see tool-settings-store.ts's
    // getEffectiveToolIds()), a real and permanent state, not a placeholder
    // pending a default value.
    sql: `ALTER TABLE threads ADD COLUMN tools_customized_at TEXT`,
  },
  {
    version: 34,
    // One row per timed wake-up. At most one pending per thread (partial
    // unique index). Rows cascade away with their thread; settled rows are
    // kept as history alongside the transcript card that mirrors them.
    sql: `
      CREATE TABLE IF NOT EXISTS thread_wakeups (
        id             TEXT PRIMARY KEY,
        thread_id      TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        note           TEXT NOT NULL,
        fire_at        TEXT NOT NULL,
        status         TEXT NOT NULL,
        chain_depth    INTEGER NOT NULL,
        created_at     TEXT NOT NULL,
        settled_at     TEXT,
        settled_by     TEXT,
        cancel_reason  TEXT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS thread_wakeups_one_pending
        ON thread_wakeups(thread_id) WHERE status = 'pending';
    `,
  },
  {
    version: 43,
    // Nullable, no backfill — NULL means not archived. Archiving is a
    // field, not a type change, so the column lives on every thread type
    // even though the Archive/Unarchive actions are only ever exposed for
    // 'chat' threads (see the design doc's D1).
    sql: `ALTER TABLE threads ADD COLUMN archived_at TEXT`,
  },
  {
    version: 47,
    // Nullable, no backfill — NULL means not oriented to any wiki. See
    // docs/superpowers/specs/2026-11-16-chat-wiki-orientation-menu-design.md.
    sql: `ALTER TABLE threads ADD COLUMN active_wiki_id TEXT`,
  },
];

// ---------------------------------------------------------------------------
// ThreadStore
// ---------------------------------------------------------------------------

export class ThreadStore extends BaseStore {
  constructor(db: SqliteDatabase) {
    super(db);
    this.runMigrations(MIGRATIONS);
  }

  // -------------------------------------------------------------------------
  // Thread metadata
  // -------------------------------------------------------------------------

  // Speculative, idempotent row creation for a threadId a composer is
  // already using client-side but that has no row yet — a brand-new thread,
  // or the fresh successor right after Replace Thread (see
  // docs/superpowers/specs/2026-11-20-thread-scoped-actions-before-first-message-design.md).
  // Empty placeholder title; upsertThreadOnFirstMessage below corrects
  // title/type the moment a real message arrives. A true no-op if a row
  // already exists, regardless of message count — unlike
  // upsertThreadOnFirstMessage, this never overwrites.
  ensureThreadExists(threadId: string, type: ThreadType = 'chat'): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO threads (id, title, created_at, updated_at, type) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(threadId, '', now, now, type);
  }

  // Inserts the threads row on the first message of a new thread; a no-op if
  // the row already exists with messages already in it. Call this before the
  // first insertMessage() of a turn, not on every turn. If the row already
  // exists but is still message-less (created speculatively by
  // ensureThreadExists above, never by a real message), this corrects its
  // placeholder title/type to the real ones instead of leaving them stuck.
  upsertThreadOnFirstMessage(threadId: string, titleSeed: string, type: ThreadType = 'chat'): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO threads (id, title, created_at, updated_at, type)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, type = excluded.type, updated_at = excluded.updated_at
         WHERE (SELECT COUNT(*) FROM thread_messages WHERE thread_id = threads.id) = 0`,
      )
      .run(threadId, titleSeed, now, now, type);
  }

  // Bumps updated_at — new message activity, a rename, or a title regen all
  // count (see docs/Design/2026-07-18-persistent-conversation-memory-design.md).
  touchThread(threadId: string): void {
    this.db
      .prepare(`UPDATE threads SET updated_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), threadId);
  }

  // `excludeArchived`/`updatedAfter` are only ever passed by the sidebar's
  // own (type-less) thread fetch — see threads.route.ts's GET '/' and the
  // design doc's D13. Every other caller (an explicit `?type=X`, or
  // `?type=all`) omits them and keeps today's fully unfiltered behavior.
  listThreads(filter?: {
    type?: ThreadType;
    excludeArchived?: boolean;
    updatedAfter?: string;
  }): ThreadSummary[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.type) {
      clauses.push('type = ?');
      params.push(filter.type);
    }
    if (filter?.excludeArchived) {
      clauses.push('archived_at IS NULL');
    }
    if (filter?.updatedAfter) {
      clauses.push('updated_at >= ?');
      params.push(filter.updatedAfter);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM threads ${where} ORDER BY updated_at DESC`)
      .all(...params) as RawThreadRow[];
    return rows.map(mapThreadRow);
  }

  getThreadMeta(id: string): ThreadSummary | null {
    const row = this.db.prepare(`SELECT * FROM threads WHERE id = ?`).get(id) as
      RawThreadRow | undefined;
    return row ? mapThreadRow(row) : null;
  }

  // Returns null if the thread doesn't exist; the caller (handler layer) maps
  // that to a 404. Renaming counts as activity — bumps updated_at.
  renameThread(id: string, title: string): ThreadSummary | null {
    const now = new Date().toISOString();
    const result = this.db
      .prepare(`UPDATE threads SET title = ?, updated_at = ? WHERE id = ?`)
      .run(title, now, id);
    if (result.changes === 0) return null;
    return this.getThreadMeta(id);
  }

  // Runs fn inside one SQLite transaction on the shared connection, so
  // handler-layer code that must write atomically across stores (e.g.
  // Replace Thread: archive+rename here, patchWorkspace on WorkspaceStore)
  // can compose their already-public methods without reaching into another
  // store's own `db` (protected on the shared BaseStore) or a cross-package
  // change — safe because every store sharing this file's connection goes
  // through the same `this.db` (see the migration-numbering comment above:
  // "Version numbers must be unique across ALL stores sharing this
  // database"). `fn` must be synchronous — better-sqlite3 transactions
  // cannot wrap async work.
  runInTransaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  // Deletes the threads row and all of its thread_messages rows. Does NOT
  // touch the LangGraph checkpointer — the handler layer composes that call
  // separately, since ThreadStore has no knowledge of LangGraph.
  deleteThread(id: string): boolean {
    const doDelete = this.db.transaction((threadId: string) => {
      this.db.prepare(`DELETE FROM thread_messages WHERE thread_id = ?`).run(threadId);
      return this.db.prepare(`DELETE FROM threads WHERE id = ?`).run(threadId);
    });
    const result = doDelete(id);
    return result.changes > 0;
  }

  createForkedThread(
    newThreadId: string,
    title: string,
    forkedFromThreadId: string,
    forkedFromSeq: number,
    type: ThreadType = 'chat',
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO threads (id, title, created_at, updated_at, forked_from_thread_id, forked_from_seq, type)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(newThreadId, title, now, now, forkedFromThreadId, forkedFromSeq, type);
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  private nextSeq(threadId: string): number {
    const row = this.db
      .prepare(`SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM thread_messages WHERE thread_id = ?`)
      .get(threadId) as { next: number };
    return row.next;
  }

  // Assigns the next seq and inserts the row, in the same transaction as the
  // seq lookup (better-sqlite3 is synchronous/single-connection, so this is
  // atomic in practice — see the design doc's "seq generation" note).
  insertMessage(threadId: string, message: NewThreadMessageInput): ThreadMessageRecord {
    const now = new Date().toISOString();
    const insert = this.db.transaction(() => {
      const seq = this.nextSeq(threadId);
      this.db
        .prepare(
          `INSERT INTO thread_messages
             (id, thread_id, seq, kind, status, retry_of, checkpoint_id, payload, provider, model, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          message.id,
          threadId,
          seq,
          message.kind,
          message.status ?? null,
          message.retryOf ?? null,
          message.checkpointId ?? null,
          JSON.stringify(message.payload),
          message.provider ?? null,
          message.model ?? null,
          now,
          now,
        );
      return seq;
    });
    const seq = insert();
    return {
      id: message.id,
      threadId,
      seq,
      kind: message.kind,
      status: message.status ?? null,
      retryOf: message.retryOf ?? null,
      checkpointId: message.checkpointId ?? null,
      payload: message.payload,
      provider: message.provider ?? null,
      model: message.model ?? null,
      createdAt: now,
      updatedAt: now,
    };
  }

  // Partial update of an existing row (e.g. streaming -> done, pending -> done).
  // No-op if the row doesn't exist.
  updateMessage(threadId: string, id: string, patch: UpdateThreadMessageInput): void {
    const sets: string[] = [];
    const values: unknown[] = [];

    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (patch.checkpointId !== undefined) {
      sets.push('checkpoint_id = ?');
      values.push(patch.checkpointId);
    }
    if (patch.payload !== undefined) {
      sets.push('payload = ?');
      values.push(JSON.stringify(patch.payload));
    }

    const now = new Date().toISOString();
    sets.push('updated_at = ?');
    values.push(now);

    this.db
      .prepare(`UPDATE thread_messages SET ${sets.join(', ')} WHERE thread_id = ? AND id = ?`)
      .run(...values, threadId, id);
  }

  // A single row, or null if it doesn't exist. updateMessage() replaces
  // `payload` wholesale rather than merging (see its own tests), so a caller
  // that needs to patch just one field of an existing payload (e.g.
  // resolveHitlPrompt adding `answer`) fetches the current row first.
  getMessage(threadId: string, id: string): ThreadMessageRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM thread_messages WHERE thread_id = ? AND id = ?`)
      .get(threadId, id) as RawMessageRow | undefined;
    return row ? mapMessageRow(row) : null;
  }

  // The newest still-pending HITL prompt in each of the given threads, in
  // one query — the Kanban board needs the question a waiting task is asking
  // for every card at once (see the board-v2 design, §1.6). Threads with no
  // pending prompt are simply absent from the map.
  listPendingHitlPrompts(threadIds: string[]): Map<string, ThreadMessageRecord> {
    const result = new Map<string, ThreadMessageRecord>();
    if (threadIds.length === 0) return result;
    const placeholders = threadIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT * FROM thread_messages
         WHERE kind = 'hitl_prompt' AND status = 'pending' AND thread_id IN (${placeholders})
         ORDER BY seq DESC`,
      )
      .all(...threadIds) as RawMessageRow[];
    for (const row of rows) {
      if (!result.has(row.thread_id)) result.set(row.thread_id, mapMessageRow(row));
    }
    return result;
  }

  // Telemetry read (docs/superpowers/specs/2026-11-28-task-hitl-telemetry-design.md
  // §4.1): every stored Loop-Guard Escalation by kind, owning thread type and
  // Escalation Answer. A gauge over what is stored now — threads are
  // deletable (ADR-0078). Mirrored copies of a Task Run's prompt (they carry
  // payload.sourcePromptId) are skipped so one escalation never counts twice.
  // thread_messages has no index on kind; this scans it per scrape.
  queryLoopGuardEscalations(): Array<{
    kind: string;
    context: string;
    answer: string;
    count: number;
  }> {
    const kinds = LOOP_GUARD_ESCALATION_KINDS.map(() => '?').join(', ');
    return this.db
      .prepare(
        `SELECT
           json_extract(m.payload, '$.kind') AS kind,
           th.type AS context,
           CASE
             WHEN m.status = 'pending' THEN 'pending'
             WHEN json_extract(m.payload, '$.answer') = ? THEN 'continue'
             WHEN json_extract(m.payload, '$.answer') = ? THEN 'stop_and_summarize'
             ELSE 'custom'
           END AS answer,
           COUNT(*) AS count
         FROM thread_messages m
         JOIN threads th ON th.id = m.thread_id
         WHERE m.kind = 'hitl_prompt'
           AND json_extract(m.payload, '$.kind') IN (${kinds})
           AND json_extract(m.payload, '$.sourcePromptId') IS NULL
         GROUP BY kind, context, answer`,
      )
      .all(CONTINUE_CHOICE, STOP_AND_SUMMARIZE_CHOICE, ...LOOP_GUARD_ESCALATION_KINDS) as Array<{
      kind: string;
      context: string;
      answer: string;
      count: number;
    }>;
  }

  // Returns the id of the thread's most recent message if it's a failed
  // (status: 'error') assistant turn, or null otherwise. Retry only ever
  // targets the tail — see the design doc's retry scope constraint. Always
  // considers the raw last row regardless of showErrorMessages, since this
  // checks actual state, not display visibility.
  resolveRetryTarget(threadId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT id, kind, status FROM thread_messages WHERE thread_id = ? ORDER BY seq DESC LIMIT 1`,
      )
      .get(threadId) as { id: string; kind: string; status: string | null } | undefined;
    if (row && row.kind === 'assistant' && row.status === 'error') return row.id;
    return null;
  }

  // Sweeps any tool_call rows still 'pending' for this thread to 'interrupted'
  // when the enclosing turn fails — see the design doc's "Dangling tool_call
  // rows" note. There is only ever one turn in flight per thread, so no
  // per-turn scoping beyond thread_id is needed.
  interruptPendingToolCalls(threadId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE thread_messages
         SET status = 'interrupted', updated_at = ?
         WHERE thread_id = ? AND kind = 'tool_call' AND status = 'pending'`,
      )
      .run(now, threadId);
  }

  // Returns the thread's messages, newest-`limit` capped (soft cap, no
  // pagination — see design doc's "Out of Scope"), oldest-first for display.
  // Always includes every row, including a failed (status: 'error')
  // assistant row that a later retry has superseded — annotated
  // `superseded: true` rather than hidden, so the UI can render it
  // collapsed instead of silently dropping it (see the chat-formatting
  // design doc's retry-visibility section). Callers that want superseded
  // rows excluded (e.g. search-conversation.tool.ts feeding an LLM context)
  // filter on that flag themselves.
  getThreadMessages(
    threadId: string,
    opts: { limit?: number; afterMessageId?: string } = {},
  ): ThreadMessageRecord[] {
    const { limit = 200, afterMessageId } = opts;
    const rows = this.db
      .prepare(`SELECT * FROM thread_messages WHERE thread_id = ? ORDER BY seq DESC LIMIT ?`)
      .all(threadId, limit) as RawMessageRow[];
    let chronological = rows.reverse();

    if (afterMessageId) {
      const cursor = this.db
        .prepare(`SELECT seq FROM thread_messages WHERE thread_id = ? AND id = ?`)
        .get(threadId, afterMessageId) as { seq: number } | undefined;
      if (cursor) chronological = chronological.filter((r) => r.seq > cursor.seq);
    }

    const supersededIds = new Set(
      chronological.filter((r) => r.retry_of !== null).map((r) => r.retry_of),
    );
    return chronological.map((r) => ({
      ...mapMessageRow(r),
      superseded: r.status === 'error' && supersededIds.has(r.id),
    }));
  }

  getThread(id: string, opts: { afterMessageId?: string } = {}): ThreadDetail | null {
    const meta = this.getThreadMeta(id);
    if (!meta) return null;
    return { ...meta, messages: this.getThreadMessages(id, opts) };
  }

  // -------------------------------------------------------------------------
  // Fork support
  // -------------------------------------------------------------------------

  // Finds the checkpoint_id anchored at the nearest completed
  // (status: 'done') assistant turn at or before atSeq. Null if none
  // qualifies (e.g. atSeq lands before any turn completed).
  resolveForkCheckpointId(threadId: string, atSeq: number): string | null {
    const row = this.db
      .prepare(
        `SELECT checkpoint_id FROM thread_messages
         WHERE thread_id = ? AND kind = 'assistant' AND status = 'done' AND seq <= ?
         ORDER BY seq DESC LIMIT 1`,
      )
      .get(threadId, atSeq) as { checkpoint_id: string | null } | undefined;
    return row?.checkpoint_id ?? null;
  }

  // Copies thread_messages rows where seq <= atSeq into newThreadId, ids and
  // timestamps preserved (the composite PK scopes ids per-thread, so no
  // remapping is needed — see design doc's fork mechanics).
  copyMessagesToNewThread(sourceThreadId: string, newThreadId: string, atSeq: number): void {
    const rows = this.db
      .prepare(`SELECT * FROM thread_messages WHERE thread_id = ? AND seq <= ? ORDER BY seq ASC`)
      .all(sourceThreadId, atSeq) as RawMessageRow[];

    const insert = this.db.prepare(
      `INSERT INTO thread_messages
         (id, thread_id, seq, kind, status, retry_of, checkpoint_id, payload, provider, model, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertAll = this.db.transaction((rowsToCopy: RawMessageRow[]) => {
      for (const r of rowsToCopy) {
        insert.run(
          r.id,
          newThreadId,
          r.seq,
          r.kind,
          r.status,
          r.retry_of,
          r.checkpoint_id,
          r.payload,
          r.provider,
          r.model,
          r.created_at,
          r.updated_at,
        );
      }
    });
    insertAll(rows);
  }

  updateThreadModel(threadId: string, provider: string | null, model: string | null): void {
    this.db
      .prepare(`UPDATE threads SET provider = ?, model = ?, updated_at = ? WHERE id = ?`)
      .run(provider, model, new Date().toISOString(), threadId);
  }

  // Marks a thread as having an explicit tool-selection snapshot (see
  // ToolSettingsStore.setThreadTools, which writes the actual thread_tools
  // rows — the two calls are made together by the PUT /threads/:id/tools
  // handler, never independently). Does not bump updated_at: a tool-config
  // change isn't conversation activity and shouldn't reorder the thread list.
  markThreadToolsCustomized(threadId: string): void {
    this.db
      .prepare(`UPDATE threads SET tools_customized_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), threadId);
  }

  // Reverts a thread to tracking global tool defaults live. Paired with
  // ToolSettingsStore.resetThreadTools, which clears the thread_tools rows.
  resetThreadToolsCustomization(threadId: string): void {
    this.db.prepare(`UPDATE threads SET tools_customized_at = NULL WHERE id = ?`).run(threadId);
  }

  // Sets (or, with wikiId: null, clears) the thread's mechanical wiki
  // orientation. Deliberately does not bump updated_at — orienting to a
  // wiki isn't conversation activity any more than a tool-selection change
  // is (see markThreadToolsCustomized above), so it shouldn't reorder the
  // thread in the sidebar.
  setActiveWikiId(threadId: string, wikiId: string | null): void {
    this.db.prepare(`UPDATE threads SET active_wiki_id = ? WHERE id = ?`).run(wikiId, threadId);
  }

  // Archiving/unarchiving is not conversation activity (same reasoning as
  // markThreadToolsCustomized above) — neither bumps updated_at. One
  // consequence worth knowing: unarchiving a thread that's also older than
  // the Sidebar Retention Window won't make it reappear in the sidebar on
  // its own — Archive and the Retention Window are deliberately independent
  // mechanisms (see the design doc), not one subsuming the other. Only
  // actually continuing the thread (which does bump updated_at, via
  // updateThreadModel above) brings it back.
  archiveThread(id: string): ThreadSummary | null {
    const result = this.db
      .prepare(`UPDATE threads SET archived_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id);
    if (result.changes === 0) return null;
    return this.getThreadMeta(id);
  }

  unarchiveThread(id: string): ThreadSummary | null {
    const result = this.db.prepare(`UPDATE threads SET archived_at = NULL WHERE id = ?`).run(id);
    if (result.changes === 0) return null;
    return this.getThreadMeta(id);
  }
}

// ---------------------------------------------------------------------------
// Boot wiring — mirrors api/src/services/observability.ts
// ---------------------------------------------------------------------------

let _store: ThreadStore | null = null;

export function bootThreadStore(db: SqliteDatabase): void {
  _store = new ThreadStore(db);
  logger.info('Thread store opened');
}

export function getThreadStore(): ThreadStore {
  if (!_store) throw new Error('Thread store not initialised — call bootThreadStore() first');
  return _store;
}
