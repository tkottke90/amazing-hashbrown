import { z } from 'zod';
import { BaseStore, type DbMigration, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import { CAPABILITY_IDS } from './catalog-values.js';
import { candidateKey, type CandidateIdentity, type JudgeIdentity } from './setup-key.js';
import type { RunRecord, RunStatus, TrialRecord, TrialErrorKind } from './report.js';
import type { StoredEvalCase } from './evals-json-to-scenarios.js';
import type { JudgeCheckResult } from './judge-check.js';
import type { Calibration } from './calibration.js';

// schema_migrations is shared by every store on the one connection, so version
// numbers are unique app-wide. 49 is the first free number (the highest in use
// when this was written was 48, in lib/observability/src/store.ts). Re-check
// every *.MIGRATIONS array before changing it.
// Version 49: user-facing evaluations (batches, runs, trials, judge checks, custom cases).
// Version 51: running_at on batches and runs.
// Version 50: Timeout Calibrations. Check no other store has taken 50 before merging.
const MIGRATIONS: DbMigration[] = [
  {
    version: 49,
    sql: `
      CREATE TABLE IF NOT EXISTS evaluation_batches (
        batch_id     TEXT PRIMARY KEY,
        created_at   TEXT NOT NULL,
        ended_at     TEXT,
        stop_reason  TEXT CHECK(stop_reason IN ('user','provider_failures','spend_guard','interrupted'))
      );

      CREATE TABLE IF NOT EXISTS evaluation_runs (
        run_id                  TEXT PRIMARY KEY,
        batch_id                TEXT NOT NULL REFERENCES evaluation_batches(batch_id),
        position                INTEGER NOT NULL,
        evaluation_id           TEXT NOT NULL,
        capability              TEXT,
        candidate_key           TEXT NOT NULL,
        setup_key               TEXT NOT NULL,
        provider                TEXT NOT NULL,
        model                   TEXT NOT NULL,
        temperature             REAL,
        top_p                   REAL,
        top_k                   INTEGER,
        repeat_penalty          REAL,
        num_ctx                 INTEGER,
        judge_provider          TEXT,
        judge_model             TEXT,
        evaluation_content_hash TEXT NOT NULL,
        skill_content_hash      TEXT,
        catalog_version         TEXT NOT NULL,
        trials_per_scenario     INTEGER NOT NULL,
        status                  TEXT NOT NULL CHECK(status IN ('queued','running','complete','stopped','interrupted')),
        started_at              TEXT NOT NULL,
        ended_at                TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_evaluation_runs_setup     ON evaluation_runs(setup_key);
      CREATE INDEX IF NOT EXISTS idx_evaluation_runs_candidate ON evaluation_runs(candidate_key);
      CREATE INDEX IF NOT EXISTS idx_evaluation_runs_batch     ON evaluation_runs(batch_id);

      CREATE TABLE IF NOT EXISTS evaluation_trials (
        trial_id       TEXT PRIMARY KEY,
        run_id         TEXT NOT NULL REFERENCES evaluation_runs(run_id) ON DELETE CASCADE,
        scenario_id    TEXT NOT NULL,
        trial_number   INTEGER NOT NULL,
        result         TEXT NOT NULL CHECK(result IN ('passed','failed','errored','unscored')),
        error_kind     TEXT CHECK(error_kind IN ('timed_out','provider_error','other')),
        latency_ms     INTEGER,
        input_tokens   INTEGER,
        output_tokens  INTEGER,
        cost_usd       REAL,
        details        TEXT CHECK(details IS NULL OR json_valid(details))
      );
      CREATE INDEX IF NOT EXISTS idx_evaluation_trials_run ON evaluation_trials(run_id);

      CREATE TABLE IF NOT EXISTS evaluation_judge_checks (
        judge_key    TEXT PRIMARY KEY,
        provider     TEXT NOT NULL,
        model        TEXT NOT NULL,
        agreed       INTEGER NOT NULL,
        total        INTEGER NOT NULL,
        disagreed    TEXT NOT NULL CHECK(json_valid(disagreed)),
        checked_at   TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS evaluation_custom_cases (
        skill_name  TEXT NOT NULL,
        case_id     TEXT NOT NULL,
        body        TEXT NOT NULL CHECK(json_valid(body)),
        updated_at  TEXT NOT NULL,
        PRIMARY KEY (skill_name, case_id)
      );
    `,
  },
  {
    // Added after 49 shipped, so it cannot live in 49: databases that already
    // ran 49 would never get the table.
    version: 50,
    sql: `
      CREATE TABLE IF NOT EXISTS evaluation_calibrations (
        provider       TEXT NOT NULL,
        model          TEXT NOT NULL,
        tiny_ms        INTEGER NOT NULL,
        normal_ms      INTEGER NOT NULL,
        large_ms       INTEGER NOT NULL,
        large_tokens   INTEGER NOT NULL,
        tokens_estimated INTEGER NOT NULL,
        cold_load_ms   INTEGER NOT NULL,
        timeout_ms     INTEGER NOT NULL,
        measured_at    TEXT NOT NULL,
        PRIMARY KEY (provider, model)
      );
    `,
  },
  {
    // When work actually began, so queue wait is not counted as run time.
    version: 51,
    sql: `
      ALTER TABLE evaluation_batches ADD COLUMN running_at TEXT;
      ALTER TABLE evaluation_runs ADD COLUMN running_at TEXT;
    `,
  },
];

export type BatchStopReason = 'user' | 'provider_failures' | 'spend_guard' | 'interrupted';

export interface NewBatch {
  batchId: string;
  createdAt: string;
}

export interface NewRun {
  runId: string;
  batchId: string;
  position: number;
  evaluationId: string;
  capability: RunRecord['capability'];
  candidate: CandidateIdentity;
  judge: JudgeIdentity | null;
  evaluationContentHash: string;
  setupKey: string;
  skillContentHash: string | null;
  catalogVersion: string;
  trialsPerScenario: number;
  startedAt: string;
}

export interface NewTrial extends TrialRecord {
  trialId: string;
  inputTokens?: number;
  outputTokens?: number;
  details?: unknown;
}

export interface RunFilters {
  setupKey?: string;
  candidateKey?: string;
  batchId?: string;
  evaluationId?: string;
}

export interface TrialDetailRecord {
  scenarioId: string;
  trialNumber: number;
  result: TrialRecord['result'];
  errorKind?: TrialErrorKind;
  details?: unknown;
}

export class DeleteBlockedError extends Error {
  constructor() {
    super('Cannot delete results while a Run is queued or running');
    this.name = 'DeleteBlockedError';
  }
}

const RunRowSchema = z.object({
  run_id: z.string(),
  evaluation_id: z.string(),
  capability: z.enum(CAPABILITY_IDS).nullable(),
  provider: z.string(),
  model: z.string(),
  temperature: z.number().nullable(),
  top_p: z.number().nullable(),
  top_k: z.number().nullable(),
  repeat_penalty: z.number().nullable(),
  num_ctx: z.number().nullable(),
  judge_provider: z.string().nullable(),
  judge_model: z.string().nullable(),
  setup_key: z.string(),
  skill_content_hash: z.string().nullable(),
  catalog_version: z.string(),
  trials_per_scenario: z.number(),
  status: z.enum(['queued', 'running', 'complete', 'stopped', 'interrupted']),
  started_at: z.string(),
  ended_at: z.string().nullable(),
  running_at: z.string().nullable().optional(),
});

const TrialRowSchema = z.object({
  run_id: z.string(),
  scenario_id: z.string(),
  trial_number: z.number(),
  result: z.enum(['passed', 'failed', 'errored', 'unscored']),
  error_kind: z.enum(['timed_out', 'provider_error', 'other']).nullable(),
  latency_ms: z.number().nullable(),
  cost_usd: z.number().nullable(),
});

const JudgeCheckRowSchema = z.object({
  provider: z.string(),
  model: z.string(),
  agreed: z.number(),
  total: z.number(),
  disagreed: z.string(),
  checked_at: z.string(),
});

const CalibrationRowSchema = z.object({
  provider: z.string(),
  model: z.string(),
  tiny_ms: z.number(),
  normal_ms: z.number(),
  large_ms: z.number(),
  large_tokens: z.number(),
  tokens_estimated: z.number(),
  cold_load_ms: z.number(),
  timeout_ms: z.number(),
  measured_at: z.string(),
});

export interface StoredJudgeCheck extends JudgeCheckResult {
  provider: string;
  model: string;
  checkedAt: string;
}

export class UserEvaluationsStore extends BaseStore {
  constructor(db: SqliteDatabase) {
    super(db);
    this.runMigrations(MIGRATIONS);
  }

  createBatch(batch: NewBatch): void {
    this.db
      .prepare('INSERT INTO evaluation_batches (batch_id, created_at) VALUES (?, ?)')
      .run(batch.batchId, batch.createdAt);
  }

  // The Batch left the queue and began work.
  markBatchRunning(batchId: string, at: string): void {
    this.db
      .prepare(
        'UPDATE evaluation_batches SET running_at = COALESCE(running_at, ?) WHERE batch_id = ?',
      )
      .run(at, batchId);
  }

  finishBatch(batchId: string, endedAt: string, stopReason: BatchStopReason | null): void {
    this.db
      .prepare('UPDATE evaluation_batches SET ended_at = ?, stop_reason = ? WHERE batch_id = ?')
      .run(endedAt, stopReason, batchId);
  }

  getBatch(batchId: string): {
    batchId: string;
    createdAt: string;
    endedAt: string | null;
    runningAt: string | null;
    stopReason: BatchStopReason | null;
  } | null {
    const row = this.db
      .prepare('SELECT * FROM evaluation_batches WHERE batch_id = ?')
      .get(batchId) as
      | {
          batch_id: string;
          created_at: string;
          ended_at: string | null;
          running_at: string | null;
          stop_reason: BatchStopReason | null;
        }
      | undefined;
    return row
      ? {
          batchId: row.batch_id,
          createdAt: row.created_at,
          endedAt: row.ended_at,
          runningAt: row.running_at ?? null,
          stopReason: row.stop_reason,
        }
      : null;
  }

  createRun(run: NewRun): void {
    const c = run.candidate;
    this.db
      .prepare(
        `INSERT INTO evaluation_runs
           (run_id, batch_id, position, evaluation_id, capability, candidate_key, setup_key,
            provider, model, temperature, top_p, top_k, repeat_penalty, num_ctx,
            judge_provider, judge_model, evaluation_content_hash, skill_content_hash,
            catalog_version, trials_per_scenario, status, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
      )
      .run(
        run.runId,
        run.batchId,
        run.position,
        run.evaluationId,
        run.capability,
        candidateKey(c),
        run.setupKey,
        c.provider,
        c.model,
        c.temperature,
        c.topP,
        c.topK,
        c.repeatPenalty,
        c.numCtx,
        run.judge?.provider ?? null,
        run.judge?.model ?? null,
        run.evaluationContentHash,
        run.skillContentHash,
        run.catalogVersion,
        run.trialsPerScenario,
        run.startedAt,
      );
  }

  // The Run began work; running_at is kept from the first time only.
  markRunRunning(runId: string, at: string): void {
    this.db
      .prepare(
        "UPDATE evaluation_runs SET status = 'running', running_at = COALESCE(running_at, ?) WHERE run_id = ?",
      )
      .run(at, runId);
  }

  setRunStatus(runId: string, status: RunStatus, endedAt?: string): void {
    this.db
      .prepare(
        'UPDATE evaluation_runs SET status = ?, ended_at = COALESCE(?, ended_at) WHERE run_id = ?',
      )
      .run(status, endedAt ?? null, runId);
  }

  appendTrial(runId: string, trial: NewTrial): void {
    this.db
      .prepare(
        `INSERT INTO evaluation_trials
           (trial_id, run_id, scenario_id, trial_number, result, error_kind,
            latency_ms, input_tokens, output_tokens, cost_usd, details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trial.trialId,
        runId,
        trial.scenarioId,
        trial.trialNumber,
        trial.result,
        trial.errorKind ?? null,
        trial.latencyMs ?? null,
        trial.inputTokens ?? null,
        trial.outputTokens ?? null,
        trial.costUsd ?? null,
        trial.details === undefined ? null : JSON.stringify(trial.details),
      );
  }

  // Boot recovery (spec 6): a Run left queued or running by a restart becomes
  // interrupted, with no auto-resume. Returns how many Runs changed.
  markInterrupted(endedAt: string): number {
    const doIt = this.db.transaction(() => {
      const runs = this.db
        .prepare(
          `UPDATE evaluation_runs SET status = 'interrupted', ended_at = ?
           WHERE status IN ('queued','running')`,
        )
        .run(endedAt).changes;
      this.db
        .prepare(
          `UPDATE evaluation_batches SET ended_at = ?, stop_reason = 'interrupted'
           WHERE ended_at IS NULL`,
        )
        .run(endedAt);
      return runs;
    });
    return doIt();
  }

  findRuns(filters: RunFilters = {}): RunRecord[] {
    const where: string[] = [];
    const values: string[] = [];
    if (filters.setupKey) {
      where.push('setup_key = ?');
      values.push(filters.setupKey);
    }
    if (filters.candidateKey) {
      where.push('candidate_key = ?');
      values.push(filters.candidateKey);
    }
    if (filters.batchId) {
      where.push('batch_id = ?');
      values.push(filters.batchId);
    }
    if (filters.evaluationId) {
      where.push('evaluation_id = ?');
      values.push(filters.evaluationId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const runRows = this.db
      .prepare(`SELECT * FROM evaluation_runs ${clause} ORDER BY started_at, position`)
      .all(...values)
      .map((r) => RunRowSchema.parse(r));
    if (runRows.length === 0) return [];

    const trialsByRun = new Map<string, TrialRecord[]>();
    const placeholders = runRows.map(() => '?').join(',');
    const trialRows = this.db
      .prepare(
        `SELECT * FROM evaluation_trials WHERE run_id IN (${placeholders})
         ORDER BY scenario_id, trial_number`,
      )
      .all(...runRows.map((r) => r.run_id))
      .map((r) => TrialRowSchema.parse(r));
    for (const t of trialRows) {
      const list = trialsByRun.get(t.run_id) ?? [];
      list.push({
        scenarioId: t.scenario_id,
        trialNumber: t.trial_number,
        result: t.result,
        ...(t.error_kind ? { errorKind: t.error_kind as TrialErrorKind } : {}),
        ...(t.latency_ms !== null ? { latencyMs: t.latency_ms } : {}),
        ...(t.cost_usd !== null ? { costUsd: t.cost_usd } : {}),
      });
      trialsByRun.set(t.run_id, list);
    }

    return runRows.map((r) => ({
      runId: r.run_id,
      evaluationId: r.evaluation_id,
      capability: r.capability,
      candidate: {
        provider: r.provider,
        model: r.model,
        temperature: r.temperature,
        topP: r.top_p,
        topK: r.top_k,
        repeatPenalty: r.repeat_penalty,
        numCtx: r.num_ctx,
      },
      judge:
        r.judge_provider && r.judge_model
          ? { provider: r.judge_provider, model: r.judge_model }
          : null,
      setupKey: r.setup_key,
      skillContentHash: r.skill_content_hash,
      catalogVersion: r.catalog_version,
      trialsPerScenario: r.trials_per_scenario,
      status: r.status,
      startedAt: r.started_at,
      runningAt: r.running_at ?? null,
      endedAt: r.ended_at,
      trials: trialsByRun.get(r.run_id) ?? [],
    }));
  }

  // Past latencies of one Candidate, for the duration estimate.
  findLatencies(candidateKeyValue: string): number[] {
    return (
      this.db
        .prepare(
          `SELECT t.latency_ms AS ms FROM evaluation_trials t
           JOIN evaluation_runs r ON r.run_id = t.run_id
           WHERE r.candidate_key = ? AND t.latency_ms IS NOT NULL AND t.result != 'errored'`,
        )
        .all(candidateKeyValue) as Array<{ ms: number }>
    ).map((r) => r.ms);
  }

  hasActiveRuns(): boolean {
    return (
      this.db
        .prepare(`SELECT 1 FROM evaluation_runs WHERE status IN ('queued','running') LIMIT 1`)
        .get() !== undefined
    );
  }

  deleteBySetupKey(setupKey: string): number {
    return this.deleteWhere('setup_key', setupKey);
  }

  deleteByCandidateKey(candidateKeyValue: string): number {
    return this.deleteWhere('candidate_key', candidateKeyValue);
  }

  // Deleting is blocked while any matching Run is queued or running (spec 8).
  private deleteWhere(column: 'setup_key' | 'candidate_key', value: string): number {
    const doIt = this.db.transaction(() => {
      const active = this.db
        .prepare(
          `SELECT 1 FROM evaluation_runs WHERE ${column} = ? AND status IN ('queued','running') LIMIT 1`,
        )
        .get(value);
      if (active) throw new DeleteBlockedError();
      const removed = this.db
        .prepare(`DELETE FROM evaluation_runs WHERE ${column} = ?`)
        .run(value).changes;
      // A Batch left with no Runs has nothing to show, so it goes too (spec 10).
      this.db
        .prepare(
          `DELETE FROM evaluation_batches
           WHERE batch_id NOT IN (SELECT DISTINCT batch_id FROM evaluation_runs)`,
        )
        .run();
      return removed;
    });
    return doIt();
  }

  // What each Trial of a Run actually produced, for failure-mode analysis and
  // the Report drill-down. Kept apart from findRuns so lists stay light.
  findTrialDetails(runId: string): TrialDetailRecord[] {
    return this.db
      .prepare(
        `SELECT scenario_id, trial_number, result, error_kind, details
         FROM evaluation_trials WHERE run_id = ? ORDER BY scenario_id, trial_number`,
      )
      .all(runId)
      .map((row) => {
        const r = row as {
          scenario_id: string;
          trial_number: number;
          result: TrialRecord['result'];
          error_kind: string | null;
          details: string | null;
        };
        return {
          scenarioId: r.scenario_id,
          trialNumber: r.trial_number,
          result: r.result,
          ...(r.error_kind ? { errorKind: r.error_kind as TrialErrorKind } : {}),
          details: r.details === null ? undefined : (JSON.parse(r.details) as unknown),
        };
      });
  }

  saveJudgeCheck(
    judgeKeyValue: string,
    judge: JudgeIdentity,
    result: JudgeCheckResult,
    checkedAt: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO evaluation_judge_checks (judge_key, provider, model, agreed, total, disagreed, checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(judge_key) DO UPDATE SET
           agreed = excluded.agreed, total = excluded.total,
           disagreed = excluded.disagreed, checked_at = excluded.checked_at`,
      )
      .run(
        judgeKeyValue,
        judge.provider,
        judge.model,
        result.agreed,
        result.total,
        JSON.stringify(result.disagreed),
        checkedAt,
      );
  }

  getJudgeCheck(judgeKeyValue: string, warnBelow: number): StoredJudgeCheck | null {
    const raw = this.db
      .prepare('SELECT * FROM evaluation_judge_checks WHERE judge_key = ?')
      .get(judgeKeyValue);
    if (!raw) return null;
    const row = JudgeCheckRowSchema.parse(raw);
    return {
      provider: row.provider,
      model: row.model,
      agreed: row.agreed,
      total: row.total,
      warn: row.agreed < warnBelow,
      disagreed: z.array(z.string()).parse(JSON.parse(row.disagreed)),
      checkedAt: row.checked_at,
    };
  }

  saveCalibration(c: Calibration): void {
    this.db
      .prepare(
        `INSERT INTO evaluation_calibrations
           (provider, model, tiny_ms, normal_ms, large_ms, large_tokens, tokens_estimated, cold_load_ms, timeout_ms, measured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider, model) DO UPDATE SET
           tiny_ms = excluded.tiny_ms, normal_ms = excluded.normal_ms, large_ms = excluded.large_ms,
           large_tokens = excluded.large_tokens, tokens_estimated = excluded.tokens_estimated,
           cold_load_ms = excluded.cold_load_ms, timeout_ms = excluded.timeout_ms,
           measured_at = excluded.measured_at`,
      )
      .run(
        c.provider,
        c.model,
        c.tinyMs,
        c.normalMs,
        c.largeMs,
        c.largeTokens,
        c.largeTokensEstimated ? 1 : 0,
        c.coldLoadMs,
        c.timeoutMs,
        c.measuredAt,
      );
  }

  getCalibration(provider: string, model: string): Calibration | null {
    const raw = this.db
      .prepare('SELECT * FROM evaluation_calibrations WHERE provider = ? AND model = ?')
      .get(provider, model);
    if (!raw) return null;
    const r = CalibrationRowSchema.parse(raw);
    return {
      provider: r.provider,
      model: r.model,
      tinyMs: r.tiny_ms,
      normalMs: r.normal_ms,
      largeMs: r.large_ms,
      largeTokens: r.large_tokens,
      largeTokensEstimated: r.tokens_estimated === 1,
      coldLoadMs: r.cold_load_ms,
      timeoutMs: r.timeout_ms,
      measuredAt: r.measured_at,
    };
  }

  deleteCalibration(provider: string, model: string): boolean {
    return (
      this.db
        .prepare('DELETE FROM evaluation_calibrations WHERE provider = ? AND model = ?')
        .run(provider, model).changes > 0
    );
  }

  // Custom cases for a built-in skill, whose own evals.json is read-only.
  upsertCustomCase(skillName: string, evalCase: StoredEvalCase, updatedAt: string): void {
    this.db
      .prepare(
        `INSERT INTO evaluation_custom_cases (skill_name, case_id, body, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(skill_name, case_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
      )
      .run(skillName, String(evalCase.id), JSON.stringify(evalCase), updatedAt);
  }

  listCustomCases(skillName: string): StoredEvalCase[] {
    return (
      this.db
        .prepare('SELECT body FROM evaluation_custom_cases WHERE skill_name = ? ORDER BY rowid')
        .all(skillName) as Array<{ body: string }>
    ).map((r) => JSON.parse(r.body) as StoredEvalCase);
  }

  deleteCustomCase(skillName: string, caseId: string): boolean {
    return (
      this.db
        .prepare('DELETE FROM evaluation_custom_cases WHERE skill_name = ? AND case_id = ?')
        .run(skillName, caseId).changes > 0
    );
  }
}

let _userStore: UserEvaluationsStore | null = null;

export function bootUserEvaluations(db: SqliteDatabase): UserEvaluationsStore {
  _userStore = new UserEvaluationsStore(db);
  return _userStore;
}

export function getUserEvaluationsStore(): UserEvaluationsStore {
  if (!_userStore) {
    throw new Error('UserEvaluationsStore not initialised — call bootUserEvaluations() first');
  }
  return _userStore;
}
