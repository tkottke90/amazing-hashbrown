import { z } from 'zod';
import {
  allowedExportTypes,
  buildExportScenario,
  buildExportSource,
  ExportScenarioError,
  formatSuiteYaml,
  redactValue,
  type ExportScenarioInput,
  type ExportScenarioType,
  type ExportSource,
  type Redaction,
} from '@tkottke90/evaluations';
import type { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type {
  ThreadDetail,
  ThreadMessageRecord,
  ThreadStore,
  ThreadSummary,
  ThreadType,
} from '../../services/thread-store.js';
import type { ToolSettingsStore } from '../../services/tool-settings-store.js';
import type { Wakeup, WakeupStore } from '../../services/wakeup-store.js';
import { ALWAYS_ON_TOOL_IDS } from '../../agents/tool-access.js';
import {
  listResolvedToolSettings,
  getGlobalDefaultToolIds,
  getGloballyEnabledToolIds,
  type ResolvedToolSettingItem,
} from '../../agents/tool-config.js';
import type { ToolEntry } from '../../config/env.js';
import { forkThreadCheckpoints } from '../../agents/thread-fork.js';
import { resolveTurnModel, startTurnObservability } from '../../agents/turn-observability.js';
import { getObservabilityStore } from '../../services/observability.js';
import { buildThreadReport, renderThreadReportHtml } from '@tkottke90/thread-reports';
import { getAfterAgentState, type AfterAgentState } from '../../agents/after-agent.js';
import { recordWikiOrientation } from '../../agents/thread-message-writer.js';
import type { WikiRegistry } from '@tkottke90/llm-wiki';

// The client-facing shape (ui/src/types/thread-message.ts's ThreadMessage
// union): id/kind/seq/status live as their own DB columns in
// ThreadMessageRecord, while every other field (content, toolName, question,
// ...) lives inside `payload`, stored without id/seq/status to avoid
// duplicating them. This flattens a record back into the single object the
// client expects — payload spread first so id/kind/seq/status (the
// authoritative column values) always win over anything accidentally
// duplicated inside payload itself.
export function toClientMessage(record: ThreadMessageRecord): Record<string, unknown> {
  const payload =
    record.payload && typeof record.payload === 'object'
      ? (record.payload as Record<string, unknown>)
      : {};
  return {
    ...payload,
    id: record.id,
    kind: record.kind,
    seq: record.seq,
    ...(record.status !== null ? { status: record.status } : {}),
    // Mirror the row's provider/model/retry_of columns (never stored in the
    // payload). Omitted when null: absent means unknown or not applicable —
    // only assistant rows carry a model, only a retry row carries retryOf.
    // After the payload spread so the column wins over a same-named key.
    ...(record.provider !== null ? { provider: record.provider } : {}),
    ...(record.model !== null ? { model: record.model } : {}),
    ...(record.retryOf !== null ? { retryOf: record.retryOf } : {}),
    ...(record.superseded ? { superseded: true } : {}),
  };
}

export interface ClientThreadDetail extends Omit<ThreadDetail, 'messages'> {
  messages: Record<string, unknown>[];
  // Present only on a type='task' thread: which run of which task it
  // records — powers the read-only run view's header without a second
  // request.
  taskRun?: TaskRunSummary;
  // True while any turn holds this thread — including a headless wake-up or
  // sub-agent turn no client is streaming — so a client loading the thread
  // mid-turn shows it as busy (and can offer Stop).
  activeTurn: boolean;
}

export interface TaskRunSummary {
  taskId: string;
  taskTitle: string;
  // The Task's full description (for a Sub-Agent Task, its Sub-Agent Goal)
  // — live-joined, same as taskTitle, so it reflects the current row on
  // every GET /api/v1/threads/:id. Lets TaskRunView offer a "show full
  // instruction" disclosure for a Task type with no Task Drawer/Task File.
  taskDescription: string | null;
  // null for an Inbox task — where the run view links back to.
  workspaceId: string | null;
  runId: string;
  runNumber: number;
  status: string;
  triggerSource: string;
}

// Plain, Express-agnostic handler functions — no req/res anywhere. The
// (untested, thin) threads.route.ts maps HandlerResult failures to HTTP
// status codes; Mocha tests call these directly with plain arguments. See
// docs/Design/2026-07-18-persistent-conversation-memory-design.md.

export interface HandlerFailure {
  ok: false;
  status: 404 | 400 | 409 | 422 | 500;
  error: string;
}

export type HandlerResult<T> = { ok: true; data: T } | HandlerFailure;

function ok<T>(data: T): HandlerResult<T> {
  return { ok: true, data };
}

function notFound(error: string): HandlerFailure {
  return { ok: false, status: 404, error };
}

function serverError(error: string): HandlerFailure {
  return { ok: false, status: 500, error };
}

function invalid(error: string): HandlerFailure {
  return { ok: false, status: 400, error };
}

function unprocessable(error: string): HandlerFailure {
  return { ok: false, status: 422, error };
}

function conflict(error: string): HandlerFailure {
  return { ok: false, status: 409, error };
}

// The list response is enriched with live, non-persisted AfterAgent status —
// ThreadSummary (thread-store.ts) stays a pure DB-row shape; this is an
// API-response-only type, same layering toClientMessage() already uses.
export interface ThreadSummaryResponse extends ThreadSummary {
  afterAgentState: AfterAgentState;
  links: { self: string; afterAgentStatus: string };
  activeTurn: boolean;
}

function withAfterAgentInfo(
  thread: ThreadSummary,
  isTurnActive?: (threadId: string) => boolean,
): ThreadSummaryResponse {
  return {
    ...thread,
    afterAgentState: getAfterAgentState(thread.id),
    links: {
      self: `/api/v1/threads/${thread.id}`,
      afterAgentStatus: `/api/v1/threads/${thread.id}/after-agent-status`,
    },
    activeTurn: isTurnActive?.(thread.id) ?? false,
  };
}

export function listThreadsHandler(
  store: ThreadStore,
  filter?: { type?: ThreadType; excludeArchived?: boolean; updatedAfter?: string },
  opts: { isTurnActive?: (threadId: string) => boolean } = {},
): ThreadSummaryResponse[] {
  return store.listThreads(filter).map((t) => withAfterAgentInfo(t, opts.isTurnActive));
}

export function getAfterAgentStatusHandler(
  store: ThreadStore,
  id: string,
): HandlerResult<AfterAgentState> {
  if (!store.getThreadMeta(id)) return notFound(`Thread "${id}" not found`);
  return ok(getAfterAgentState(id));
}

export function getThreadHandler(
  store: ThreadStore,
  id: string,
  opts: {
    afterMessageId?: string;
    // Resolves a type='task' thread to its run. Injected (rather than
    // imported) so this handler stays free of the workspace store.
    taskRunFor?: (threadId: string) => TaskRunSummary | null;
    // Whether a turn currently holds the thread. Injected for the same
    // reason (the route passes active-sse-writer's mutex check).
    isTurnActive?: (threadId: string) => boolean;
  } = {},
): HandlerResult<ClientThreadDetail> {
  const detail = store.getThread(id, { afterMessageId: opts.afterMessageId });
  if (!detail) return notFound(`Thread "${id}" not found`);
  const taskRun = detail.type === 'task' ? (opts.taskRunFor?.(id) ?? null) : null;
  return ok({
    ...detail,
    messages: detail.messages.map(toClientMessage),
    ...(taskRun ? { taskRun } : {}),
    activeTurn: opts.isTurnActive?.(id) ?? false,
  });
}

export function renameThreadHandler(
  store: ThreadStore,
  id: string,
  title: string,
): HandlerResult<ThreadSummary> {
  if (!title.trim()) return invalid('title must not be empty');
  const renamed = store.renameThread(id, title.trim());
  if (!renamed) return notFound(`Thread "${id}" not found`);
  return ok(renamed);
}

export function archiveThreadHandler(store: ThreadStore, id: string): HandlerResult<ThreadSummary> {
  const archived = store.archiveThread(id);
  if (!archived) return notFound(`Thread "${id}" not found`);
  return ok(archived);
}

export function unarchiveThreadHandler(
  store: ThreadStore,
  id: string,
): HandlerResult<ThreadSummary> {
  const unarchived = store.unarchiveThread(id);
  if (!unarchived) return notFound(`Thread "${id}" not found`);
  return ok(unarchived);
}

// Mechanical (non-LLM) wiki orientation — see GLOSSARY.md's "Wiki
// Orientation" section and
// docs/superpowers/specs/2026-11-16-chat-wiki-orientation-menu-design.md.
// registry.list() is used rather than registry.load(wikiId) — load()
// returns an LlmWiki instance with no `domain` description field; the
// short description this handler needs for the confirmation card only
// exists on a WikiEntry from list().
export function setWikiOrientationHandler(
  store: ThreadStore,
  registry: WikiRegistry,
  threadId: string,
  wikiId: string,
): HandlerResult<ThreadMessageRecord> {
  // Composer-reachable before any message exists (the Orient-to-wiki menu
  // item) — ensure rather than 404, per the thread-scoped-actions-before-
  // first-message design.
  store.ensureThreadExists(threadId);

  const domain = registry.list().find((w) => w.id === wikiId);
  if (!domain) return notFound(`Wiki "${wikiId}" not found`);

  store.setActiveWikiId(threadId, wikiId);
  const record = recordWikiOrientation(
    store,
    threadId,
    crypto.randomUUID(),
    'set',
    wikiId,
    domain.domain,
  );
  if (!record) return serverError('Failed to record wiki orientation');
  return ok(record);
}

export function clearWikiOrientationHandler(
  store: ThreadStore,
  threadId: string,
): HandlerResult<ThreadMessageRecord> {
  // Same composer-reachable-before-first-message reasoning as
  // setWikiOrientationHandler above.
  store.ensureThreadExists(threadId);

  store.setActiveWikiId(threadId, null);
  const record = recordWikiOrientation(store, threadId, crypto.randomUUID(), 'cleared', null, null);
  if (!record) return serverError('Failed to record wiki orientation');
  return ok(record);
}

export async function deleteThreadHandler(
  store: ThreadStore,
  checkpointer: SqliteSaver,
  id: string,
): Promise<HandlerResult<void>> {
  const deleted = store.deleteThread(id);
  if (!deleted) return notFound(`Thread "${id}" not found`);
  await checkpointer.deleteThread(id);
  return ok(undefined);
}

export async function forkThreadHandler(
  store: ThreadStore,
  checkpointer: SqliteSaver,
  id: string,
  atSeq: number,
): Promise<HandlerResult<ClientThreadDetail>> {
  if (!Number.isInteger(atSeq) || atSeq < 1) {
    return invalid('atSeq must be a positive integer');
  }

  const source = store.getThreadMeta(id);
  if (!source) return notFound(`Thread "${id}" not found`);
  // A run thread is a read-only record of one automated task run — forking
  // it would hand the user a chat seeded with a task agent's checkpoint.
  if (source.type === 'task') return conflict('Automated run threads are read-only');
  if (source.archivedAt) return conflict('Archived threads are read-only');

  const checkpointId = store.resolveForkCheckpointId(id, atSeq);
  if (!checkpointId) {
    return invalid(
      `atSeq ${atSeq} does not resolve to a completed turn on thread "${id}" — cannot fork mid-stream or before any turn has completed`,
    );
  }

  const newThreadId = crypto.randomUUID();
  await forkThreadCheckpoints(checkpointer, id, checkpointId, newThreadId);
  store.createForkedThread(newThreadId, `${source.title} (fork)`, id, atSeq, source.type);
  store.copyMessagesToNewThread(id, newThreadId, atSeq);

  const forked = store.getThread(newThreadId);
  if (!forked) {
    // Unreachable in practice — createForkedThread just inserted this row —
    // but keeps the return type honest without a non-null assertion.
    return notFound(`Forked thread "${newThreadId}" not found immediately after creation`);
  }
  // A brand-new fork has never run a turn.
  return ok({ ...forked, messages: forked.messages.map(toClientMessage), activeTurn: false });
}

// Keep this in sync with suites/thread-titles.yaml's scenario `input`
// fields — the eval suite tests this exact prompt template.
const TITLE_PROMPT_PREFIX =
  'Summarize the following conversation as a short, specific title (no more than 6 words). Do not use quotation marks or end with punctuation. Respond with only the title, nothing else.\n\nConversation:\n';

const MAX_TITLE_MESSAGES = 20;
const MAX_TRANSCRIPT_CHARS = 4000;

// A single plain (non-streaming, non-agentic) completion over the thread's
// user/assistant content — no tools, no checkpointer. `model` is passed in
// already constructed (createProvider(provider, modelName)) so this stays
// unit-testable with a fake BaseChatModel, matching this codebase's rule to
// always mock external services in developer tests.
export async function generateTitleHandler(
  store: ThreadStore,
  model: BaseChatModel,
  threadId: string,
  provider: string | undefined,
  modelName: string | undefined,
): Promise<HandlerResult<ThreadSummary>> {
  const detail = store.getThread(threadId);
  if (!detail) return notFound(`Thread "${threadId}" not found`);

  const conversational = detail.messages.filter((m) => m.kind === 'user' || m.kind === 'assistant');
  if (conversational.length === 0) {
    return invalid(`Thread "${threadId}" has no messages to summarize`);
  }

  const transcript = conversational
    .slice(-MAX_TITLE_MESSAGES)
    .map((m) => {
      const payload = (m.payload ?? {}) as { content?: unknown };
      const speaker = m.kind === 'user' ? 'User' : 'Assistant';
      return `${speaker}: ${typeof payload.content === 'string' ? payload.content : ''}`;
    })
    .join('\n');
  const truncated =
    transcript.length > MAX_TRANSCRIPT_CHARS ? transcript.slice(-MAX_TRANSCRIPT_CHARS) : transcript;

  const prompt = `${TITLE_PROMPT_PREFIX}${truncated}`;

  const { provider: resolvedProvider, model: resolvedModel } = resolveTurnModel(
    provider,
    modelName,
  );
  const turnObs = startTurnObservability({
    threadId,
    provider: resolvedProvider,
    model: resolvedModel,
    source: 'generate-title',
    // No separate system message for this source — `prompt` above is the
    // entire input passed to model.invoke(). Stored as systemPrompt for
    // consistency with 'chat' traces even though it's not literally a
    // system message — report/UI code should treat this source's value as
    // "the effective prompt," not "the system message."
    systemPrompt: prompt,
  });

  let responseContent: unknown;
  let traceError: string | null = null;
  try {
    const response = await model.invoke(prompt, { callbacks: [turnObs.obsHandler] });
    responseContent = response.content;
  } catch (err) {
    traceError = err instanceof Error ? err.message : String(err);
    await turnObs.end(traceError);
    return serverError(`Title generation failed: ${traceError}`);
  }

  await turnObs.end(traceError);

  const rawTitle =
    typeof responseContent === 'string' ? responseContent : String(responseContent ?? '');
  const title = rawTitle
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
  if (!title) return serverError('Title generation produced an empty result');

  // Same operation a rename performs (title + bumps updated_at) — reused
  // rather than duplicated, per the design doc's "generate-title also
  // bumps updated_at" decision.
  const updated = store.renameThread(threadId, title);
  if (!updated) return notFound(`Thread "${threadId}" not found`);
  return ok(updated);
}

export async function generateThreadReportHandler(
  store: ThreadStore,
  threadId: string,
): Promise<HandlerResult<{ html: string }>> {
  // The Thread Report button is composer-reachable before any message
  // exists — ensure rather than relying on buildThreadReport's own notion
  // of "not found" for an id SQLite has simply never seen.
  store.ensureThreadExists(threadId);
  const data = buildThreadReport(threadId, {
    threadStore: store,
    observabilityStore: getObservabilityStore(),
  });
  if (!data) return notFound(`Thread "${threadId}" not found`);
  const html = await renderThreadReportHtml(data);
  return ok({ html });
}

// ---------------------------------------------------------------------------
// Per-thread tool management (issue #171)
// ---------------------------------------------------------------------------
//
// design: docs/superpowers/specs/2026-09-12-tool-management-ui-design.md §5,
// docs/superpowers/specs/2026-09-13-tool-settings-redesign-design.md §2/§6
// (internal wiring only — this file's public contract is unchanged; its two
// store-only calls now go through tool-config.ts, since "enabled"/"default
// include" moved to config.yaml)

export interface ThreadToolItem extends ResolvedToolSettingItem {
  selected: boolean;
}

export interface ThreadToolsResponse {
  customized: boolean;
  tools: ThreadToolItem[];
}

// Mirrors agents/tool-access.ts's resolveEffectiveToolIds() logic. toolsConfig
// is an optional override purely for testability (see tool-config.ts's own
// rationale) — production call sites omit it.
function computeThreadTools(
  toolSettingsStore: ToolSettingsStore,
  thread: ThreadSummary,
  toolsConfig?: Record<string, ToolEntry>,
): ThreadToolsResponse {
  const customized = thread.toolsCustomizedAt != null;
  // getThreadToolIds() returns the thread's raw stored snapshot, unfiltered
  // — intersect with what's still globally enabled, same reason
  // tool-access.ts's resolveEffectiveToolIds() does (enabled now lives in
  // config.yaml, not the SQLite table).
  const baseIds = customized
    ? new Set(
        [...toolSettingsStore.getThreadToolIds(thread.id)].filter((id) =>
          getGloballyEnabledToolIds(toolsConfig, toolSettingsStore).has(id),
        ),
      )
    : getGlobalDefaultToolIds(toolsConfig, toolSettingsStore);
  const effectiveIds = new Set([...baseIds, ...ALWAYS_ON_TOOL_IDS]);
  const tools = listResolvedToolSettings(toolsConfig, toolSettingsStore).map((tool) => ({
    ...tool,
    selected: effectiveIds.has(tool.toolId),
  }));
  return { customized, tools };
}

// toolsConfig is an optional trailing override purely for testability
// (tool-config.ts's own rationale) — the route never passes it, so this is
// additive, not a contract change for any real caller.
export function getThreadToolsHandler(
  store: ThreadStore,
  toolSettingsStore: ToolSettingsStore,
  threadId: string,
  toolsConfig?: Record<string, ToolEntry>,
): HandlerResult<ThreadToolsResponse> {
  // The # Tool Menu and Edit Tools drawer are both composer-reachable before
  // any message exists — ensure rather than 404.
  store.ensureThreadExists(threadId);
  const thread = store.getThreadMeta(threadId)!;
  return ok(computeThreadTools(toolSettingsStore, thread, toolsConfig));
}

const PutThreadToolsSchema = z.object({ toolIds: z.array(z.string()) });

// The submitted set IS the full resulting selection, not a diff (design §3:
// "snapshots the outcome" — starting from defaults and disabling one tool
// persists every other currently-default tool, minus that one). Always-on
// tools are never required in the body and are never written into
// thread_tools even if sent — computeThreadTools()'s read-time union
// already guarantees their availability regardless of what's persisted, so
// storing them too would just be redundant noise in the table.
export function putThreadToolsHandler(
  store: ThreadStore,
  toolSettingsStore: ToolSettingsStore,
  threadId: string,
  body: unknown,
  toolsConfig?: Record<string, ToolEntry>,
): HandlerResult<ThreadToolsResponse> {
  // Defensive: in the real UI, PUT is only ever reachable after the Edit
  // Tools drawer's own GET has already succeeded (and thus already ensured
  // the row), but a direct API caller could hit this without that GET.
  store.ensureThreadExists(threadId);

  const parsed = PutThreadToolsSchema.safeParse(body);
  if (!parsed.success) {
    return invalid(parsed.error.issues.map((i) => i.message).join('; '));
  }

  const globallyEnabled = getGloballyEnabledToolIds(toolsConfig, toolSettingsStore);
  const notEnabled = parsed.data.toolIds.filter((toolId) => !globallyEnabled.has(toolId));
  if (notEnabled.length > 0) {
    return invalid(`Not currently enabled globally: ${notEnabled.join(', ')}`);
  }

  toolSettingsStore.setThreadTools(threadId, parsed.data.toolIds);
  store.markThreadToolsCustomized(threadId);

  return ok(computeThreadTools(toolSettingsStore, store.getThreadMeta(threadId)!, toolsConfig));
}

export function deleteThreadToolsHandler(
  store: ThreadStore,
  toolSettingsStore: ToolSettingsStore,
  threadId: string,
  toolsConfig?: Record<string, ToolEntry>,
): HandlerResult<ThreadToolsResponse> {
  // Same defensive reasoning as putThreadToolsHandler above.
  store.ensureThreadExists(threadId);

  toolSettingsStore.resetThreadTools(threadId);
  store.resetThreadToolsCustomization(threadId);

  return ok(computeThreadTools(toolSettingsStore, store.getThreadMeta(threadId)!, toolsConfig));
}

// Validates a user action (Cancel / Trigger now) on a wake-up card: it must
// exist, belong to this thread, and still be pending. The route then asks
// WakeupRegistry to settle it — the registry, not this handler, does the
// transition, because triggering must also start the resumed turn. The
// registry re-checks pending, so a race lost after this check is a 409 too.
// See docs/superpowers/specs/2026-09-27-agent-wait-design.md §4.
export function pendingWakeupHandler(
  store: WakeupStore,
  threadId: string,
  wakeupId: string,
): HandlerResult<Wakeup> {
  const wakeup = store.get(wakeupId);
  if (!wakeup || wakeup.threadId !== threadId) {
    return notFound(`Wake-up "${wakeupId}" not found in thread "${threadId}"`);
  }
  if (wakeup.status !== 'pending') return conflict(`Wake-up has already ${wakeup.status}`);
  return ok(wakeup);
}

// ---------------------------------------------------------------------------
// Eval Export (GLOSSARY.md; ADR-0080; docs/superpowers/specs/2026-12-01-eval-export-design.md)
//
// Built from the thread's own full, uncapped messages — never from a trace,
// since threads store no trace link. Everything leaving the API is redacted
// first; the raw text never reaches an exported file.
// ---------------------------------------------------------------------------

export interface EvalExportPreview {
  turns: ExportSource['turns'];
  finalAssistantText: string;
  suggestedToolCalls: ExportSource['suggestedToolCalls'];
  allowedTypes: ExportScenarioType[];
  incomplete: boolean;
  incompleteReason?: string;
  redactions: Redaction[];
  defaultId: string;
  defaultName: string;
}

// Loads the redacted source for the assistant response at `seq`, or the
// failure that explains why that response can't be exported.
function loadRedactedExportSource(
  store: ThreadStore,
  threadId: string,
  seq: number,
): HandlerResult<{ source: ExportSource; redactions: Redaction[] }> {
  if (!Number.isInteger(seq) || seq < 1) return invalid('seq must be a positive integer');
  if (!store.getThreadMeta(threadId)) return notFound(`Thread "${threadId}" not found`);

  const messages = store.getThreadMessages(threadId, { limit: Number.MAX_SAFE_INTEGER });
  const target = messages.find((m) => m.seq === seq);
  if (!target || target.kind !== 'assistant') {
    return unprocessable(`Message ${seq} is not an assistant response`);
  }
  if (target.status !== 'done') {
    return unprocessable(
      `Message ${seq} did not finish — only completed responses can be exported`,
    );
  }

  try {
    const source = buildExportSource(messages, seq);
    const redacted = redactValue(source);
    return ok({ source: redacted.value, redactions: redacted.redactions });
  } catch (err) {
    if (err instanceof ExportScenarioError) return unprocessable(err.message);
    throw err;
  }
}

export function getEvalExportHandler(
  store: ThreadStore,
  threadId: string,
  seq: number,
): HandlerResult<EvalExportPreview> {
  const loaded = loadRedactedExportSource(store, threadId, seq);
  if (!loaded.ok) return loaded;
  const { source, redactions } = loaded.data;

  const opening = source.turns[0];
  const openingText = opening && 'user' in opening ? opening.user : '';
  return ok({
    turns: source.turns,
    finalAssistantText: source.finalAssistantText,
    suggestedToolCalls: source.suggestedToolCalls,
    allowedTypes: allowedExportTypes(source),
    incomplete: source.incomplete,
    incompleteReason: source.incompleteReason,
    redactions,
    defaultId: `thread-${threadId.slice(0, 8)}-${seq}`,
    defaultName: openingText.replace(/\s+/g, ' ').trim().slice(0, 60),
  });
}

const ArgCheckSchema = z.object({
  path: z.string().min(1),
  match: z.enum(['equals', 'contains', 'exists', 'oneOf', 'gte', 'between']),
  value: z.unknown().optional(),
});

const EvalExportBodySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.enum(['tool-call', 'tool-sequence']),
    tool: z.string(),
    argChecks: z.array(ArgCheckSchema).optional(),
    minScore: z.number().min(0).max(1).optional(),
  }),
  z.object({
    type: z.literal('llm-judge'),
    rubric: z.string(),
    minScore: z.number().min(0).max(10).optional(),
  }),
  z.object({
    type: z.literal('deterministic'),
    match: z.enum(['contains', 'exact', 'regex']),
    expected: z.string(),
  }),
]);

const EvalExportMetaSchema = z.object({
  seq: z.number().int(),
  id: z.string(),
  name: z.string(),
  purpose: z.string(),
});

export function postEvalExportHandler(
  store: ThreadStore,
  threadId: string,
  body: unknown,
): HandlerResult<{ filename: string; yaml: string }> {
  const meta = EvalExportMetaSchema.safeParse(body);
  const typed = EvalExportBodySchema.safeParse(body);
  if (!meta.success || !typed.success) {
    const issues = [...(meta.error?.issues ?? []), ...(typed.error?.issues ?? [])];
    return invalid(issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }

  const loaded = loadRedactedExportSource(store, threadId, meta.data.seq);
  if (!loaded.ok) return loaded;

  // The user's own typed fields can carry a secret too.
  const input = redactValue({
    id: meta.data.id,
    name: meta.data.name,
    purpose: meta.data.purpose,
    ...typed.data,
  }).value as ExportScenarioInput;

  try {
    const scenario = buildExportScenario(loaded.data.source, input);
    const yaml = formatSuiteYaml(
      { id: scenario.id, name: scenario.name, purpose: scenario.purpose },
      scenario,
    );
    return ok({ filename: `${scenario.id}.yaml`, yaml });
  } catch (err) {
    if (err instanceof ExportScenarioError) return invalid(err.message);
    throw err;
  }
}
