import { z } from 'zod';
import type { PaginationOptions } from '../db/types.js';

export const SpanTypeSchema = z.enum(['llm-call', 'tool-call', 'attachment']);

// Which subsystem opened this trace. Explicit rather than inferred from span
// names/content, so a trace is correctly attributable even when it has zero
// spans (e.g. a background pipeline that errors before its first LLM call —
// the exact case span-name inference cannot distinguish from a plain chat
// turn, since neither has recorded anything to infer from).
export const TraceSourceSchema = z.enum([
  'chat',
  'after-agent',
  'generate-title',
  'generate-plan',
  'wiki-curation',
  'wiki-ingestion',
  'workspace-chat',
  'workspace-summary',
  // The one-shot narrative pass over a workspace retrospective report's
  // deterministic evidence bundle (api/src/agents/workspace-retrospective-narrative.ts).
  'workspace-retrospective',
  // An automated task run (api/src/agents/task-execution.ts).
  'task-run',
  // A headless turn (api/src/agents/headless-turn.ts) triggered by a timed
  // wake-up firing (wakeup-delivery.ts) or a sub-agent completion
  // notification (sub-agent-notification.ts).
  'wakeup',
  'sub-agent-notification',
  // The loop guard's own reflection call (api/src/agents/loop-reflection.ts).
  'loop-guard',
  // A Task File's own one-off Task Goal / Handoff Notes generation calls
  // (api/src/agents/task-file-generators.ts).
  'task-file-goal',
  'task-file-handoff',
  // A Narrowed Retry's condensed "what was already tried" summary over the
  // prior Exhausted Run's transcript (api/src/agents/exhausted-run-summarizer.ts).
  // See ADR-0056, GLOSSARY.md § Narrowed Retry.
  'exhausted-run-retry',
  // The Hand-Off Guidance rewrite that folds a human's guidance into a
  // Task's title/description (api/src/agents/hand-off-guidance.ts). See
  // ADR-0057, GLOSSARY.md § Hand-Off Guidance.
  'hand-off-guidance',
  // The Generated Title one-shot call for a Sub-Agent Task
  // (api/src/agents/sub-agent-task-title.ts). See ADR-0059,
  // GLOSSARY.md § Generated Title.
  'sub-agent-task-title',
  // A single ToolMessage's condensation call, made mid-loop by the History
  // Compaction middleware once a turn is heading toward its context budget
  // (api/src/agents/history-compaction.middleware.ts). See issue #403,
  // docs/superpowers/specs/2026-11-19-history-compaction-middleware-design.md.
  'history-compaction',
]);

export const SpanRecordSchema = z.object({
  spanId: z.string(),
  traceId: z.string(),
  // For tool-call and attachment spans: the spanId of the llm-call span that
  //   decided to invoke this tool, or null when there is none yet to attach to
  //   (attachment spans are recorded once the turn's trace exists but before
  //   its first llm-call span, so this is always null for them today).
  // For llm-call spans: null (they are roots within the trace).
  parentSpanId: z.string().nullable(),
  type: SpanTypeSchema,
  // For llm-call spans: the model name (e.g. "llama3.2", "claude-sonnet-4-6").
  // For tool-call spans: the tool name (e.g. "wiki_search", "upload_image").
  // For attachment spans: "attachment-included" or "attachment-excluded".
  name: z.string(),
  startedAt: z.string(), // ISO 8601
  endedAt: z.string().nullable(),
  latencyMs: z.number().nullable(),
  // Token counts for llm-call spans; null for tool-call and attachment spans.
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  // For llm-call spans: JSON array of tool calls the model decided to make, or a preview
  //   of the response text if no tool calls were made.
  // For tool-call spans: a preview of the tool's return value (length controlled by
  //   observability.spanOutputPreviewChars in config.yaml).
  // For attachment spans: a JSON blob with artifactId/filename/mimeType/included,
  //   plus exclusionReason when excluded (see UserMessageAttachment in
  //   api/src/agents/thread-message-writer.ts).
  outputPreview: z.string().nullable(),
  // For llm-call spans: null. The message array sent to the model is stored in the
  //   LangGraph checkpoint and is not duplicated here.
  // For tool-call spans: the full JSON-serialized arguments passed to the tool.
  //   Tool arguments are always small (they are the model's decision artifact).
  // For attachment spans: null (everything relevant is in outputPreview).
  inputPreview: z.string().nullable(),
  error: z.string().nullable(),
  // True only for a tool-call span whose call paused the graph for a HITL
  // answer (ask_user, shell_exec's approval) rather than failing — detected
  // at the source by the thrown GraphInterrupt's `name`, never inferred from
  // tool name or error text (see ADR-0075, GLOSSARY.md "Interrupted Span").
  // Always false for llm-call/attachment spans and for a tool-call span that
  // didn't interrupt. error is always null when this is true.
  interrupted: z.boolean(),
});

export const TraceRecordSchema = z.object({
  traceId: z.string(),
  // The conversation thread this trace belongs to.
  threadId: z.string().nullable(),
  // The autonomous task this trace belongs to (populated once the Task System exists).
  taskId: z.string().nullable(),
  provider: z.string(), // e.g. "local", "anthropic"
  model: z.string(), // e.g. "llama3.2", "claude-sonnet-4-6"
  source: TraceSourceSchema,
  startedAt: z.string(), // ISO 8601; satisfies BaseRecord.createdAt semantics
  endedAt: z.string().nullable(),
  totalTokens: z.number(),
  totalCostEstimate: z.number().nullable(), // in USD; populated by Usage & Cost Tracking (TODO #2)
  // The system/framing prompt in effect for this trace, captured once per
  // trace (not per span) to avoid duplication — see SpanRecordSchema's own
  // comment on why prompt content isn't stored per-span. Semantics vary by
  // source: for 'chat' it's the harness system prompt from buildSystemPrompt();
  // for 'generate-title' it's the whole input prompt (that source has no
  // separate system message — see threads.handlers.ts); for 'after-agent' it's
  // always null — that source runs multiple distinct prompts (summarize/
  // classify/extract/merge) within one trace, none of which is "a system
  // prompt" in this sense.
  //
  // For turns run through the chat agents, this is overwritten on the turn's
  // first model call with the system message actually sent to the model
  // (after tool-access filtering and <tool_guidance> injection) — see
  // api/src/agents/model-input-snapshot.middleware.ts. So: the effective
  // prompt when captured, otherwise the prompt known at startTrace().
  systemPrompt: z.string().nullable(),
  // Names of the tools bound to the model on this trace's first model call,
  // as the model saw them (bound names, e.g. playwright__browser_click), after
  // skill gating and per-thread tool access filtering. Null means "not
  // captured" — historical rows, and sources that don't run the chat agent
  // middleware chain — which is distinct from [] (captured, no tools bound).
  tools: z.array(z.string()).nullable(),
  // Why this trace's run ultimately failed, if it did — set when the agent
  // run throws (e.g. the provider errors out mid-stream). Complements
  // SpanRecordSchema's per-span `error`: a span-level error only exists if
  // some LLM/tool call was actually dispatched, so this is what covers a
  // run that fails before any span exists at all (the same "zero-span
  // trace" concern `source` above was introduced to handle). Null for a
  // trace that hasn't failed, and for historical rows predating this field.
  error: z.string().nullable(),
});

// TraceSummary — metrics only; no content fields.
// Use for conversation lists, dashboard widgets, and cost display.
// Avoids joining the spans table so it is fast even for large histories.
export const TraceSummarySchema = TraceRecordSchema.extend({
  spanCount: z.number(),
  llmCallCount: z.number(),
  toolCallCount: z.number(),
});

// TraceWithSpans — full trace detail including per-span content previews.
// Use for the evaluation harness, the trace detail view, and debugging.
export const TraceWithSpansSchema = TraceRecordSchema.extend({
  spans: z.array(SpanRecordSchema),
});

export type SpanType = z.infer<typeof SpanTypeSchema>;
export type TraceSource = z.infer<typeof TraceSourceSchema>;
export type SpanRecord = z.infer<typeof SpanRecordSchema>;
export type TraceRecord = z.infer<typeof TraceRecordSchema>;
export type TraceSummary = z.infer<typeof TraceSummarySchema>;
export type TraceWithSpans = z.infer<typeof TraceWithSpansSchema>;

// SpanNode — spans organized as a traversable tree.
// The root nodes are llm-call spans; their children are the tool-call spans
// that were triggered by that specific model call.
export type SpanNode = SpanRecord & { children: SpanNode[] };

// TraceFilters — query parameters accepted by ObservabilityStore.list().
// Extends PaginationOptions so all stores share the same pagination shape.
export interface TraceFilters extends PaginationOptions {
  threadId?: string;
  taskId?: string;
  // Returns only traces where startedAt >= since (ISO date string).
  since?: string;
}
