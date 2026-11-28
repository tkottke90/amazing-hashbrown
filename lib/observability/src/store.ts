import { z } from 'zod';
import {
  BaseStore,
  type IReadDao,
  type DbMigration,
  type SqliteDatabase,
} from '@tkottke90/llm-common-types/db';
import { SpanTypeSchema, TraceSourceSchema } from '@tkottke90/llm-common-types/traces';
import type {
  TraceSummary,
  TraceWithSpans,
  SpanRecord,
  TraceFilters,
  TraceSource,
} from '@tkottke90/llm-common-types/traces';

// ---------------------------------------------------------------------------
// Types for write operations
// ---------------------------------------------------------------------------

export interface StartTraceParams {
  threadId?: string;
  taskId?: string;
  provider: string;
  model: string;
  // Which subsystem is opening this trace. Optional so existing callers that
  // genuinely don't care (most test fixtures) don't need updating — defaults
  // to 'chat', the common case. Every real call site in api/ passes this
  // explicitly.
  source?: TraceSource;
  // The system/framing prompt in effect for this trace — see
  // TraceRecordSchema's comment for how semantics vary by source. Omitted
  // (stored as null) for sources where no single field can represent it
  // (see api/src/agents/after-agent.ts).
  systemPrompt?: string;
}

// What the model actually received on a turn's first model call — written by
// api/src/agents/model-input-snapshot.middleware.ts. systemPrompt is omitted
// when the system message wasn't a plain string; the trace then keeps the
// prompt it was started with.
export interface ModelInputParams {
  tools: string[];
  systemPrompt?: string;
}

export interface EndTraceParams {
  totalTokens: number;
  totalCostEstimate?: number;
  // Why the trace's run ultimately failed, if it did — see the version-9
  // migration's comment. Omitted/undefined and null both mean "no error".
  error?: string | null;
}

// ---------------------------------------------------------------------------
// Zod schemas — parse and transform raw SQLite rows into typed records
// ---------------------------------------------------------------------------

// observability_traces.tools holds a JSON array of tool names, or NULL when
// nothing was captured. Anything that doesn't parse to a string array reads
// as null ("not captured") rather than throwing — a corrupt snapshot must
// not make the whole trace unreadable.
function parseTools(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((t) => typeof t === 'string') ? parsed : null;
  } catch {
    return null;
  }
}

// Used by findById() and find() — the GROUP BY query always returns span counts.
const RawTraceSummarySchema = z
  .object({
    trace_id: z.string(),
    thread_id: z.string().nullable(),
    task_id: z.string().nullable(),
    provider: z.string(),
    model: z.string(),
    source: TraceSourceSchema,
    started_at: z.string(),
    ended_at: z.string().nullable(),
    total_tokens: z.number(),
    total_cost_estimate: z.number().nullable(),
    system_prompt: z.string().nullable(),
    tools: z.string().nullable(),
    error: z.string().nullable(),
    // COUNT() returns 0 for empty sets; SUM() returns null for empty sets.
    span_count: z.number(),
    llm_call_count: z
      .number()
      .nullable()
      .transform((v) => v ?? 0),
    tool_call_count: z
      .number()
      .nullable()
      .transform((v) => v ?? 0),
  })
  .transform((row) => ({
    traceId: row.trace_id,
    threadId: row.thread_id,
    taskId: row.task_id,
    provider: row.provider,
    model: row.model,
    source: row.source,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    totalTokens: row.total_tokens,
    totalCostEstimate: row.total_cost_estimate,
    systemPrompt: row.system_prompt,
    tools: parseTools(row.tools),
    error: row.error,
    spanCount: row.span_count,
    llmCallCount: row.llm_call_count,
    toolCallCount: row.tool_call_count,
  }));

// Used by getTrace() — basic trace row without span count aggregates.
const RawTraceRecordSchema = z
  .object({
    trace_id: z.string(),
    thread_id: z.string().nullable(),
    task_id: z.string().nullable(),
    provider: z.string(),
    model: z.string(),
    source: TraceSourceSchema,
    started_at: z.string(),
    ended_at: z.string().nullable(),
    total_tokens: z.number(),
    total_cost_estimate: z.number().nullable(),
    system_prompt: z.string().nullable(),
    tools: z.string().nullable(),
    error: z.string().nullable(),
  })
  .transform((row) => ({
    traceId: row.trace_id,
    threadId: row.thread_id,
    taskId: row.task_id,
    provider: row.provider,
    model: row.model,
    source: row.source,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    totalTokens: row.total_tokens,
    totalCostEstimate: row.total_cost_estimate,
    systemPrompt: row.system_prompt,
    tools: parseTools(row.tools),
    error: row.error,
  }));

// Used by getTrace() for the spans array.
const RawSpanSchema = z
  .object({
    span_id: z.string(),
    trace_id: z.string(),
    parent_span_id: z.string().nullable(),
    type: SpanTypeSchema,
    name: z.string(),
    started_at: z.string(),
    ended_at: z.string().nullable(),
    latency_ms: z.number().nullable(),
    input_tokens: z.number().nullable(),
    output_tokens: z.number().nullable(),
    output_preview: z.string().nullable(),
    input_preview: z.string().nullable(),
    error: z.string().nullable(),
    interrupted: z.number(),
  })
  .transform((row) => ({
    spanId: row.span_id,
    traceId: row.trace_id,
    parentSpanId: row.parent_span_id,
    type: row.type,
    name: row.name,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    latencyMs: row.latency_ms,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    outputPreview: row.output_preview,
    inputPreview: row.input_preview,
    error: row.error,
    interrupted: row.interrupted === 1,
  }));

// Used by queryToolCallStats() — one row per distinct tool-call span name.
const RawToolCallStatsSchema = z
  .object({
    name: z.string(),
    total: z.number(),
    // SUM() returns null for empty sets; GROUP BY guarantees ≥1 row per
    // group here, but coerce defensively anyway, same as tool_call_count above.
    failed: z
      .number()
      .nullable()
      .transform((v) => v ?? 0),
  })
  .transform((row) => ({ name: row.name, total: row.total, failed: row.failed }));

export type ToolCallStatsRow = z.output<typeof RawToolCallStatsSchema>;

// Used by queryToolCallSpans() — the raw previews of one tool's call spans.
const RawToolCallSpanSchema = z
  .object({
    started_at: z.string(),
    input_preview: z.string().nullable(),
    output_preview: z.string().nullable(),
  })
  .transform((row) => ({
    startedAt: row.started_at,
    inputPreview: row.input_preview,
    outputPreview: row.output_preview,
  }));

export type ToolCallSpanRow = z.output<typeof RawToolCallSpanSchema>;

// ---------------------------------------------------------------------------
// DDL migrations
// ---------------------------------------------------------------------------

// Each entry is applied once at startup in ascending version order.
// Version numbers must be unique across ALL features that share this database.
const MIGRATIONS: DbMigration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS observability_traces (
        trace_id            TEXT PRIMARY KEY,
        thread_id           TEXT,
        task_id             TEXT,
        provider            TEXT NOT NULL,
        model               TEXT NOT NULL,
        started_at          TEXT NOT NULL,
        ended_at            TEXT,
        total_tokens        INTEGER NOT NULL DEFAULT 0,
        total_cost_estimate REAL
      );

      CREATE TABLE IF NOT EXISTS observability_spans (
        span_id         TEXT PRIMARY KEY,
        trace_id        TEXT NOT NULL REFERENCES observability_traces(trace_id),
        parent_span_id  TEXT,
        type            TEXT NOT NULL,
        name            TEXT NOT NULL,
        started_at      TEXT NOT NULL,
        ended_at        TEXT,
        latency_ms      INTEGER,
        input_tokens    INTEGER,
        output_tokens   INTEGER,
        output_preview  TEXT,
        input_preview   TEXT,
        error           TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_observability_spans_trace   ON observability_spans(trace_id);
      CREATE INDEX IF NOT EXISTS idx_observability_traces_thread ON observability_traces(thread_id);
      CREATE INDEX IF NOT EXISTS idx_observability_traces_task   ON observability_traces(task_id);
      CREATE INDEX IF NOT EXISTS idx_observability_traces_time   ON observability_traces(started_at);
    `,
  },
  {
    // Explicit source ('chat' | 'after-agent' | 'generate-title') so a trace
    // is correctly attributable even with zero spans (e.g. a background
    // pipeline erroring before its first LLM call) — previously only
    // inferable from span names, which is blind to exactly that case.
    // Existing rows default to 'chat', the common case.
    version: 5,
    sql: `
      ALTER TABLE observability_traces ADD COLUMN source TEXT NOT NULL DEFAULT 'chat';
    `,
  },
  {
    // Captures the system/framing prompt in effect for a trace — see
    // TraceRecordSchema's comment on why this lives per-trace, not per-span,
    // and how semantics differ by source. Version 8 is EvaluationsStore's
    // parallel eval_runs.system_prompt column — see that file's MIGRATIONS.
    version: 7,
    sql: `
      ALTER TABLE observability_traces ADD COLUMN system_prompt TEXT;
    `,
  },
  {
    // Records why a trace's graph run failed, for the case span-level
    // errors can't cover — a run that throws before any span exists (the
    // same "zero-span trace" concern version 5's `source` column exists to
    // handle, there for attribution rather than failure reason). NULL for
    // successful traces and for all pre-existing rows (historical debris
    // from before this column existed — left as NULL, not backfilled).
    version: 9,
    sql: `
      ALTER TABLE observability_traces ADD COLUMN error TEXT;
    `,
  },
  {
    // Snapshot of the tool names bound to the model on a trace's first model
    // call (JSON array) — see recordModelInput(). NULL for pre-existing rows
    // and for sources that never record one; not backfilled, since the
    // historical tool set can't be reconstructed.
    version: 33,
    sql: `
      ALTER TABLE observability_traces ADD COLUMN tools TEXT;
    `,
  },
  {
    // True only for a tool-call span whose call paused the graph for a HITL
    // answer (ask_user, shell_exec's approval) rather than failing — see
    // ADR-0075, GLOSSARY.md "Interrupted Span". Existing rows default to
    // false, same as they already read today (no backfill — see that ADR's
    // accepted consequence).
    version: 48,
    sql: `
      ALTER TABLE observability_spans ADD COLUMN interrupted INTEGER NOT NULL DEFAULT 0;
    `,
  },
];

// ---------------------------------------------------------------------------
// ObservabilityStore
// ---------------------------------------------------------------------------

export class ObservabilityStore extends BaseStore implements IReadDao<TraceSummary, TraceFilters> {
  // Pass an already-open Database connection (created via openDatabase() from
  // @tkottke90/llm-common-types/db). The constructor applies any pending DDL
  // migrations and returns a ready-to-use store.
  constructor(db: SqliteDatabase) {
    super(db);
    this.runMigrations(MIGRATIONS);
  }

  // ---------------------------------------------------------------------------
  // Write API
  // ---------------------------------------------------------------------------

  // Opens a new trace record for the given thread/task. Returns the traceId.
  // Call this before invoking the agent for a turn.
  startTrace(params: StartTraceParams): string {
    const traceId = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO observability_traces (trace_id, thread_id, task_id, provider, model, source, started_at, total_tokens, system_prompt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        traceId,
        params.threadId ?? null,
        params.taskId ?? null,
        params.provider,
        params.model,
        params.source ?? 'chat',
        new Date().toISOString(),
        params.systemPrompt ?? null,
      );
    return traceId;
  }

  // Records the tools and system prompt the model actually received. First
  // call per trace wins (the `tools IS NULL` guard): a turn's later model
  // calls no-op here, so callers need no bookkeeping of their own. When
  // systemPrompt is omitted, the prompt passed to startTrace() is kept.
  recordModelInput(traceId: string, params: ModelInputParams): void {
    this.db
      .prepare(
        `UPDATE observability_traces
         SET tools = ?, system_prompt = COALESCE(?, system_prompt)
         WHERE trace_id = ? AND tools IS NULL`,
      )
      .run(JSON.stringify(params.tools), params.systemPrompt ?? null, traceId);
  }

  // Closes the trace record with final token counts and optional cost estimate.
  // Call this after the agent turn completes.
  endTrace(traceId: string, params: EndTraceParams): void {
    this.db
      .prepare(
        `UPDATE observability_traces
         SET ended_at = ?, total_tokens = ?, total_cost_estimate = ?, error = ?
         WHERE trace_id = ?`,
      )
      .run(
        new Date().toISOString(),
        params.totalTokens,
        params.totalCostEstimate ?? null,
        params.error ?? null,
        traceId,
      );
  }

  // Persists a batch of spans in a single transaction. Called by the
  // ObservabilityCallbackHandler after the agent turn completes.
  saveSpans(spans: SpanRecord[]): void {
    if (spans.length === 0) return;

    const insert = this.db.prepare(
      `INSERT INTO observability_spans
         (span_id, trace_id, parent_span_id, type, name,
          started_at, ended_at, latency_ms,
          input_tokens, output_tokens,
          output_preview, input_preview, error, interrupted)
       VALUES
         (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const insertAll = this.db.transaction((rows: SpanRecord[]) => {
      for (const s of rows) {
        insert.run(
          s.spanId,
          s.traceId,
          s.parentSpanId ?? null,
          s.type,
          s.name,
          s.startedAt,
          s.endedAt ?? null,
          s.latencyMs ?? null,
          s.inputTokens ?? null,
          s.outputTokens ?? null,
          s.outputPreview ?? null,
          s.inputPreview ?? null,
          s.error ?? null,
          s.interrupted ? 1 : 0,
        );
      }
    });

    insertAll(spans);
  }

  // ---------------------------------------------------------------------------
  // IReadDao implementation — TraceSummary shape (metrics only)
  // ---------------------------------------------------------------------------

  // Returns the TraceSummary for a single trace, or null if not found.
  // Use this for cost display and dashboard widgets.
  findById(traceId: string): TraceSummary | null {
    const row = this.db
      .prepare(
        `SELECT
           t.*,
           COUNT(s.span_id)                                    AS span_count,
           SUM(CASE WHEN s.type = 'llm-call'  THEN 1 ELSE 0 END) AS llm_call_count,
           SUM(CASE WHEN s.type = 'tool-call' THEN 1 ELSE 0 END) AS tool_call_count
         FROM observability_traces t
         LEFT JOIN observability_spans s ON s.trace_id = t.trace_id
         WHERE t.trace_id = ?
         GROUP BY t.trace_id`,
      )
      .get(traceId);

    return row ? RawTraceSummarySchema.parse(row) : null;
  }

  // Returns a list of TraceSummaries, newest first.
  // Use this for the conversation list, dashboard, and cost reports.
  find(filters?: TraceFilters): TraceSummary[] {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (filters?.threadId) {
      conditions.push('t.thread_id = ?');
      values.push(filters.threadId);
    }
    if (filters?.taskId) {
      conditions.push('t.task_id = ?');
      values.push(filters.taskId);
    }
    if (filters?.since) {
      conditions.push('t.started_at >= ?');
      values.push(filters.since);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filters?.limit ?? 50;
    const offset = filters?.offset ?? 0;

    const rows = this.db
      .prepare(
        `SELECT
           t.*,
           COUNT(s.span_id)                                    AS span_count,
           SUM(CASE WHEN s.type = 'llm-call'  THEN 1 ELSE 0 END) AS llm_call_count,
           SUM(CASE WHEN s.type = 'tool-call' THEN 1 ELSE 0 END) AS tool_call_count
         FROM observability_traces t
         LEFT JOIN observability_spans s ON s.trace_id = t.trace_id
         ${where}
         GROUP BY t.trace_id
         ORDER BY t.started_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all([...values, limit, offset]);

    return rows.map((row) => RawTraceSummarySchema.parse(row));
  }

  // ---------------------------------------------------------------------------
  // Extended read — TraceWithSpans shape (full detail)
  // ---------------------------------------------------------------------------

  // Returns the full trace with all spans, or null if not found.
  // Use this for the evaluation harness and trace detail views.
  getTrace(traceId: string): TraceWithSpans | null {
    const traceRow = this.db
      .prepare('SELECT * FROM observability_traces WHERE trace_id = ?')
      .get(traceId);

    if (!traceRow) return null;

    const spanRows = this.db
      .prepare('SELECT * FROM observability_spans WHERE trace_id = ? ORDER BY started_at ASC')
      .all(traceId);

    const trace = RawTraceRecordSchema.parse(traceRow);
    const spans = spanRows.map((row) => RawSpanSchema.parse(row));

    return { ...trace, spans };
  }

  // Per-tool call/failure counts across all tool-call spans, all-time (no
  // date range — nothing needs a narrower range yet). "Failed" is `error IS
  // NOT NULL`; HITL-interrupted spans carry `error: null`, so they're never
  // counted as failed.
  queryToolCallStats(): ToolCallStatsRow[] {
    const rows = this.db
      .prepare(
        `SELECT name,
                COUNT(*) AS total,
                SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END) AS failed
         FROM observability_spans
         WHERE type = 'tool-call'
         GROUP BY name`,
      )
      .all();
    return rows.map((row) => RawToolCallStatsSchema.parse(row));
  }

  /**
   * Every `tool-call` span for one tool, newest first, reduced to the fields
   * needed to read what was asked and what came back. Lets a caller derive
   * per-call usage (e.g. harness-docs search outcomes) from spans without a
   * second store.
   */
  queryToolCallSpans(name: string): ToolCallSpanRow[] {
    const rows = this.db
      .prepare(
        `SELECT started_at, input_preview, output_preview
         FROM observability_spans
         WHERE type = 'tool-call' AND name = ?
         ORDER BY started_at DESC`,
      )
      .all(name);
    return rows.map((row) => RawToolCallSpanSchema.parse(row));
  }
}
