// Curation Runs and their items, in the shared database. At most one run is
// open at a time; the partial unique index enforces it.
import { randomUUID } from 'node:crypto';
import { BaseStore, type DbMigration, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import type { LintCheckId, LintDetail } from '@tkottke90/llm-wiki';
import type { Suggestion } from '../agents/orphan-suggester.js';
import type { CurationAction, Decision, TargetKind } from './curation-actions.js';

export type RunStatus = 'collecting' | 'ready' | 'applying' | 'applied' | 'discarded' | 'failed';
export const OPEN_STATUSES: readonly RunStatus[] = ['collecting', 'ready', 'applying'];

export interface CurationRun {
  id: string;
  threadId: string;
  status: RunStatus;
  provider: string | null;
  model: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ItemFinding {
  check: LintCheckId;
  message: string;
  detail?: LintDetail;
}

export interface ItemDraft {
  wikiId: string;
  targetKind: TargetKind;
  /** Relative to the wiki root; empty for a wiki-level item. */
  path: string;
  contentHash: string | null;
  findings: ItemFinding[];
  recommendation: CurationAction[] | null;
}

export interface ApplyResult {
  status: 'applied' | 'skipped' | 'failed';
  message?: string;
}

export interface CurationItem extends ItemDraft {
  id: string;
  runId: string;
  decision: Decision | null;
  result: ApplyResult | null;
  /** The model's reason, or why there is no recommendation. */
  note: string | null;
  /** Set once nothing more will be recommended for this item. */
  analysedAt: string | null;
  /** For an orphan: the pages that could link to it. */
  suggestions: Suggestion[] | null;
  createdAt: string;
  updatedAt: string;
}

// Version numbers are shared by every store on the database, and a number that
// is already recorded is skipped. 49-51 are used by the user-evaluations store on
// another branch, so curation starts at 52.
const MIGRATIONS: DbMigration[] = [
  {
    version: 52,
    sql: `
      CREATE TABLE IF NOT EXISTS curation_runs (
        id          TEXT PRIMARY KEY,
        thread_id   TEXT NOT NULL,
        status      TEXT NOT NULL,
        provider    TEXT,
        model       TEXT,
        error       TEXT,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS curation_runs_one_open
        ON curation_runs((1)) WHERE status IN ('collecting', 'ready', 'applying');

      CREATE TABLE IF NOT EXISTS curation_items (
        id              TEXT PRIMARY KEY,
        run_id          TEXT NOT NULL REFERENCES curation_runs(id) ON DELETE CASCADE,
        wiki_id         TEXT NOT NULL,
        target_kind     TEXT NOT NULL,
        path            TEXT NOT NULL,
        content_hash    TEXT,
        findings        TEXT NOT NULL,
        recommendation  TEXT,
        decision        TEXT,
        apply_result    TEXT,
        note            TEXT,
        analysed_at     TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        UNIQUE (run_id, wiki_id, path)
      );
    `,
  },
  { version: 53, sql: `ALTER TABLE curation_items ADD COLUMN suggestions TEXT;` },
];

interface RunRow {
  id: string;
  thread_id: string;
  status: RunStatus;
  provider: string | null;
  model: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

interface ItemRow {
  id: string;
  run_id: string;
  wiki_id: string;
  target_kind: TargetKind;
  path: string;
  content_hash: string | null;
  findings: string;
  recommendation: string | null;
  decision: string | null;
  apply_result: string | null;
  note: string | null;
  analysed_at: string | null;
  suggestions: string | null;
  created_at: string;
  updated_at: string;
}

const json = <T>(value: string | null): T | null =>
  value === null ? null : (JSON.parse(value) as T);

function mapRun(row: RunRow): CurationRun {
  return {
    id: row.id,
    threadId: row.thread_id,
    status: row.status,
    provider: row.provider,
    model: row.model,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapItem(row: ItemRow): CurationItem {
  return {
    id: row.id,
    runId: row.run_id,
    wikiId: row.wiki_id,
    targetKind: row.target_kind,
    path: row.path,
    contentHash: row.content_hash,
    findings: JSON.parse(row.findings) as ItemFinding[],
    recommendation: json<CurationAction[]>(row.recommendation),
    decision: json<Decision>(row.decision),
    result: json<ApplyResult>(row.apply_result),
    note: row.note,
    analysedAt: row.analysed_at,
    suggestions: json<Suggestion[]>(row.suggestions),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class CurationStore extends BaseStore {
  constructor(db: SqliteDatabase) {
    super(db);
    this.runMigrations(MIGRATIONS);
  }

  /** Returns null when a run is already open. */
  createRun(input: { threadId: string; provider?: string; model?: string }): CurationRun | null {
    if (this.getOpenRun()) return null;
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO curation_runs (id, thread_id, status, provider, model, created_at, updated_at)
         VALUES (?, ?, 'collecting', ?, ?, ?, ?)`,
      )
      .run(id, input.threadId, input.provider ?? null, input.model ?? null, now, now);
    return this.getRun(id);
  }

  getRun(id: string): CurationRun | null {
    const row = this.db.prepare(`SELECT * FROM curation_runs WHERE id = ?`).get(id) as
      RunRow | undefined;
    return row ? mapRun(row) : null;
  }

  getOpenRun(): CurationRun | null {
    const row = this.db
      .prepare(
        `SELECT * FROM curation_runs WHERE status IN ('collecting', 'ready', 'applying') LIMIT 1`,
      )
      .get() as RunRow | undefined;
    return row ? mapRun(row) : null;
  }

  /** Moves a run on only if it is still in one of `from`; returns whether it did. */
  setStatus(id: string, from: RunStatus[], to: RunStatus, error?: string): boolean {
    const marks = from.map(() => '?').join(', ');
    return (
      this.db
        .prepare(
          `UPDATE curation_runs SET status = ?, error = COALESCE(?, error), updated_at = ?
           WHERE id = ? AND status IN (${marks})`,
        )
        .run(to, error ?? null, new Date().toISOString(), id, ...from).changes > 0
    );
  }

  /** Adds an item; a target already in the run is left as it is. */
  addItem(runId: string, draft: ItemDraft, awaitingAnalysis = false): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO curation_items
           (id, run_id, wiki_id, target_kind, path, content_hash, findings, recommendation,
            analysed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        runId,
        draft.wikiId,
        draft.targetKind,
        draft.path,
        draft.contentHash,
        JSON.stringify(draft.findings),
        draft.recommendation ? JSON.stringify(draft.recommendation) : null,
        awaitingAnalysis ? null : now,
        now,
        now,
      );
  }

  listItems(runId: string): CurationItem[] {
    return (
      this.db
        .prepare(`SELECT * FROM curation_items WHERE run_id = ? ORDER BY wiki_id, path`)
        .all(runId) as ItemRow[]
    ).map(mapItem);
  }

  getItem(id: string): CurationItem | null {
    const row = this.db.prepare(`SELECT * FROM curation_items WHERE id = ?`).get(id) as
      ItemRow | undefined;
    return row ? mapItem(row) : null;
  }

  setDecision(itemId: string, decision: Decision | null): void {
    this.db
      .prepare(`UPDATE curation_items SET decision = ?, updated_at = ? WHERE id = ?`)
      .run(decision ? JSON.stringify(decision) : null, new Date().toISOString(), itemId);
  }

  setAnalysis(
    itemId: string,
    recommendation: CurationAction[] | null,
    note: string,
    suggestions: Suggestion[] | null = null,
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE curation_items
         SET recommendation = ?, note = ?, suggestions = ?, analysed_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        recommendation ? JSON.stringify(recommendation) : null,
        note || null,
        suggestions?.length ? JSON.stringify(suggestions) : null,
        now,
        now,
        itemId,
      );
  }

  setResult(itemId: string, result: ApplyResult): void {
    this.db
      .prepare(`UPDATE curation_items SET apply_result = ?, updated_at = ? WHERE id = ?`)
      .run(JSON.stringify(result), new Date().toISOString(), itemId);
  }
}

let instance: CurationStore | undefined;

export function bootCurationStore(db: SqliteDatabase): CurationStore {
  instance = new CurationStore(db);
  return instance;
}

export function getCurationStore(): CurationStore {
  if (!instance) throw new Error('CurationStore has not been booted');
  return instance;
}
