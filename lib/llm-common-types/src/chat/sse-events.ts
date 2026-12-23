import { z } from 'zod';
import { HitlKindSchema } from './hitl.js';

export const ChatErrorCategorySchema = z.enum([
  'auth',
  'billing',
  'rate_limit',
  'context_length',
  'content_policy',
  'unavailable',
  'network',
  'unknown',
  // Not a failure — the turn was explicitly stopped (Stop button, or a
  // provider request timeout after a turn was abandoned). See
  // docs/superpowers/specs/2026-09-21-interactive-chat-cancel-design.md.
  'cancelled',
  // Client-side only — the browser lost the turn's live SSE connection
  // (idle timeout, proxy drop). The server keeps running the turn; the UI
  // re-hydrates when it finishes. Distinct from 'network', which means the
  // server couldn't reach the provider. See
  // docs/superpowers/specs/2026-09-27-agent-wait-design.md §1.
  'connection_lost',
  // LangGraph's own PregelRunner threw a bare `Error("Abort")` with no
  // provider/status/type information — it does this whenever the run's
  // internal AbortSignal fires (see error-classification.ts's own comment
  // on this category for how that's told apart from a real user Stop,
  // which is classified 'cancelled' before classifyChatError ever runs).
  // Distinct from 'unknown': this is a recognized, named failure shape,
  // just one the thrower gives us no further detail about.
  'interrupted',
]);
export type ChatErrorCategory = z.infer<typeof ChatErrorCategorySchema>;

// One attachment's outcome on a turn, carried on both the user message's
// persisted payload (api's thread-message-writer.ts) and the stream_done /
// stream_error SSE events below — a single shared shape so the UI never has
// to reconcile two hand-duplicated versions of it. `included` is optional:
// the client's own optimistic bubble renders this shape before the server
// has decided it, with `included` genuinely absent rather than false.
export const UserMessageAttachmentSchema = z.object({
  id: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  included: z.boolean().optional(),
  // 'vision_unsupported': required vision and the active model didn't
  // support it. 'artifact_missing': metadata resolved but the artifact's
  // bytes were gone from disk. Present only when included is false.
  exclusionReason: z.enum(['vision_unsupported', 'artifact_missing']).optional(),
});
export type UserMessageAttachment = z.infer<typeof UserMessageAttachmentSchema>;

// A Wiki Reference's outcome on a turn — the user-staged `{wikiId, path,
// title}` tuple, carried on the user message's persisted payload exactly
// like UserMessageAttachment above. Unlike an attachment, nothing resolves
// this at send time (see docs/adr/0055-wiki-references-resolve-lazily-like-
// skills-not-attachments.md): `included`/`exclusionReason` are only ever
// populated by wiki-reference-expansion.middleware.ts's own beforeAgent
// run, not by the route handler, so a freshly sent reference always has
// `included` absent regardless of whether the page actually exists.
export const UserMessageWikiReferenceSchema = z.object({
  wikiId: z.string(),
  path: z.string(),
  title: z.string(),
  included: z.boolean().optional(),
  // 'page_missing': the page existed when staged but was gone by the time
  // the turn resolved it. Present only when included is false.
  exclusionReason: z.enum(['page_missing']).optional(),
});
export type UserMessageWikiReference = z.infer<typeof UserMessageWikiReferenceSchema>;

// `seq` is the persisted display-order value from `thread_messages.seq` (see
// docs/Design/2026-07-18-persistent-conversation-memory-design.md). It is
// optional here because it is only known once the corresponding row has been
// written server-side — populated on the events emitted at/after that write,
// left undefined on purely transient events (e.g. streaming deltas).

const TextDeltaSchema = z.object({
  type: z.literal('text_delta'),
  messageId: z.string(),
  delta: z.string(),
});

const ThoughtDeltaSchema = z.object({
  type: z.literal('thought_delta'),
  messageId: z.string(),
  delta: z.string(),
});

const ToolCallStartSchema = z.object({
  type: z.literal('tool_call_start'),
  messageId: z.string(),
  toolCallId: z.string(),
  toolName: z.string(),
  inputs: z.record(z.string(), z.unknown()),
  seq: z.number().optional(),
});

const ToolCallEndSchema = z.object({
  type: z.literal('tool_call_end'),
  toolCallId: z.string(),
  outputs: z.unknown(),
});

const HitlPromptSchema = z.object({
  type: z.literal('hitl_prompt'),
  messageId: z.string(),
  promptId: z.string(),
  question: z.string(),
  kind: HitlKindSchema,
  choices: z.array(z.string()).optional(),
  allowFreeText: z.boolean().optional(),
  approveLabel: z.string().optional(),
  approveType: z.enum(['primary', 'secondary', 'destructive']).optional(),
  rejectLabel: z.string().optional(),
  // Present when kind === 'shell_approval'
  command: z.string().optional(),
  reason: z.string().optional(),
  // The hitl_prompt row's own seq — not currently a fork target, but
  // populated for correctness/consistency with the DB truth.
  seq: z.number().optional(),
  // Same purpose as StreamDoneSchema's fields — a turn can end via either
  // event, and the assistant (and possibly user) message finalized just
  // before still needs its seq conveyed either way.
  assistantSeq: z.number().optional(),
  userSeq: z.number().optional(),
  // Present when kind === 'multiple_choice' and the prompt was triggered by
  // the recursion guard (recursion_limit_warning interrupt).
  stepsUsed: z.number().optional(),
  recursionLimit: z.number().optional(),
  // Present when kind === 'multiple_choice' and the prompt was triggered by
  // the loop guard's reflection step (loop_stagnation_warning interrupt).
  summary: z.string().optional(),
});

const IframeContentSchema = z.object({
  type: z.literal('iframe_content'),
  messageId: z.string(),
  html: z.string(),
  seq: z.number().optional(),
});

const AudioContentSchema = z.object({
  type: z.literal('audio_content'),
  messageId: z.string(),
  audioBase64: z.string(),
  mimeType: z.string(),
  seq: z.number().optional(),
});

const StreamDoneSchema = z.object({
  type: z.literal('stream_done'),
  durationMs: z.number(),
  // seq for the two messages this turn may have just created — carried on
  // the terminal event since neither user nor assistant messages otherwise
  // round-trip a seq during a live turn. Lets the UI's "fork from here"
  // action work immediately, without waiting for a reload to re-hydrate
  // seq from GET /threads/:id. assistantSeq is always present once a turn
  // completes successfully; userSeq only on the turn that created a new
  // user message (absent on HITL-resume/retry turns).
  assistantSeq: z.number().optional(),
  userSeq: z.number().optional(),
  // Per-attachment outcome (included/excluded) for every attachment this
  // turn resolved — lets the UI patch the already-rendered optimistic user
  // bubble with the authoritative result instead of waiting for a reload.
  // See StreamErrorSchema's twin comment: a turn can fail after attachments
  // already resolved, so both terminal events carry it.
  attachments: UserMessageAttachmentSchema.array().optional(),
});

const StreamErrorSchema = z.object({
  type: z.literal('stream_error'),
  error: z.string(),
  // Present when the failure could be mapped to one of the classified
  // categories (see api/src/agents/error-classification.ts) — absent for an
  // unclassified/pre-existing failure, in which case the UI falls back to a
  // generic message.
  errorCategory: ChatErrorCategorySchema.optional(),
  // See StreamDoneSchema's twin comment — attachment resolution happens
  // before the LLM call, so a turn that fails after that point still has a
  // per-attachment outcome worth patching into the UI.
  attachments: UserMessageAttachmentSchema.array().optional(),
});

const WikiUpdatedSchema = z.object({
  type: z.literal('wiki_updated'),
  pageTitle: z.string(),
  pageKind: z.enum(['created', 'updated', 'deleted']),
  wikiName: z.string(),
  path: z.string(),
  seq: z.number().optional(),
});

const WikiOrientedSchema = z.object({
  type: z.literal('wiki_oriented'),
  wikiId: z.string(),
  wikiName: z.string(),
});

const WikiDomainCreatedSchema = z.object({
  type: z.literal('wiki_domain_created'),
  wikiId: z.string(),
});

const ResourceCreatedSchema = z.object({
  type: z.literal('resource_created'),
  resourceType: z.enum(['workspace', 'project']),
  name: z.string(),
  goal: z.string().optional(),
  location: z.string(),
  workspaceId: z.string(),
  seq: z.number().optional(),
});

const ProviderWaitSchema = z.object({
  type: z.literal('provider_wait'),
  provider: z.string(),
  waiting: z.boolean(),
});

const SummarizingStartSchema = z.object({
  type: z.literal('summarizing_start'),
});

const SummarizingEndSchema = z.object({
  type: z.literal('summarizing_end'),
  // Present only when generation failed — absent on success.
  error: z.string().optional(),
});

const UsageStatsSchema = z.object({
  type: z.literal('usage_stats'),
  messageId: z.string(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  tokensPerSecond: z.number().optional(),
  contextWindowTokens: z.number().optional(),
  contextWindowLimit: z.number().nullable().optional(),
  contextUtilizationPct: z.number().optional(),
  estimatedCostUsd: z.number().optional(),
});

export const ChatSSEEventSchema = z.discriminatedUnion('type', [
  TextDeltaSchema,
  ThoughtDeltaSchema,
  ToolCallStartSchema,
  ToolCallEndSchema,
  HitlPromptSchema,
  IframeContentSchema,
  AudioContentSchema,
  StreamDoneSchema,
  StreamErrorSchema,
  WikiUpdatedSchema,
  WikiOrientedSchema,
  WikiDomainCreatedSchema,
  ResourceCreatedSchema,
  UsageStatsSchema,
  SummarizingStartSchema,
  SummarizingEndSchema,
  ProviderWaitSchema,
]);

export type ChatSSEEvent = z.infer<typeof ChatSSEEventSchema>;
