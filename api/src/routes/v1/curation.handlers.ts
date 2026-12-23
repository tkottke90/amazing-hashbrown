// Express-free logic behind /api/v1/curation.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AppBroadcastEvent } from '@tkottke90/llm-common-types/chat';
import type { WikiRegistry } from '@tkottke90/llm-wiki';
import {
  analyseItem,
  needsAnalysis,
  partnerOf,
  withoutSettled,
  type StructuredInvoke,
} from '../../agents/curation-analyzer.js';
import { actionsProblem, DecisionSchema } from '../../services/curation-actions.js';
import { acceptedItems, applyAccepted, findConflicts } from '../../services/curation-apply.js';
import { collectDrafts } from '../../services/curation-collect.js';
import type { CurationItem, CurationRun, CurationStore } from '../../services/curation-store.js';
import type { ThreadStore } from '../../services/thread-store.js';

export interface CurationDeps {
  store: CurationStore;
  threads: ThreadStore;
  registry: WikiRegistry;
  isArchived: (wikiId: string) => boolean;
  broadcast: (event: AppBroadcastEvent) => void;
  /** The run's model. Without one, items are left to be decided by hand. */
  createInvoker?: (run: CurationRun) => StructuredInvoke;
}

export type HandlerResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 400 | 404 | 409; error: string; conflicts?: string[] };

export interface RunView {
  run: CurationRun | null;
  items: CurationItem[];
}

const ok = <T>(data: T): HandlerResult<T> => ({ ok: true, data });
const fail = (status: 400 | 404 | 409, error: string, conflicts?: string[]) =>
  ({ ok: false, status, error, ...(conflicts ? { conflicts } : {}) }) as const;

const StartSchema = z
  .strictObject({ provider: z.string().min(1), model: z.string().min(1) })
  .partial();
const DecideSchema = z.strictObject({ decision: DecisionSchema.nullable() });
const BulkSchema = z.strictObject({
  itemIds: z.array(z.string()),
  decision: z.enum(['accept', 'keep', 'clear']),
});

const NO_RUN = 'There is no open curation run.';

function announce(deps: CurationDeps, runId: string): void {
  const run = deps.store.getRun(runId);
  if (run) deps.broadcast({ type: 'curation_updated', runId, status: run.status });
}

function view(deps: CurationDeps, runId: string): RunView {
  return { run: deps.store.getRun(runId), items: deps.store.listItems(runId) };
}

// A model that is down would otherwise be asked about every item in turn.
const MAX_CONSECUTIVE_FAILURES = 3;

// Lets Discard cancel the call in flight.
const inFlight = new Map<string, AbortController>();

/** Ask the model about each item still waiting. Returns why it gave up, if it did. */
async function analyseRun(
  deps: CurationDeps,
  runId: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const run = deps.store.getRun(runId)!;
  const waiting = () => deps.store.listItems(runId).filter((i) => !i.analysedAt);
  if (!waiting().length) return undefined;
  const giveUp = (reason: string) => {
    for (const item of waiting()) deps.store.setAnalysis(item.id, item.recommendation, reason);
    return reason;
  };

  let invoke: StructuredInvoke;
  try {
    if (!deps.createInvoker) return giveUp('No model is available.');
    invoke = deps.createInvoker(run);
  } catch (err) {
    return giveUp(`No model is available: ${(err as Error).message}`);
  }

  let failures = 0;
  for (let next = waiting()[0]; next; next = waiting()[0]) {
    if (deps.store.getRun(runId)?.status !== 'collecting') return undefined;
    try {
      const asked = withoutSettled(next, deps.store.listItems(runId));
      if (!needsAnalysis(asked)) {
        deps.store.setAnalysis(next.id, next.recommendation, '');
        continue;
      }
      const result = await analyseItem(invoke, deps.registry, deps.isArchived, asked, signal);
      if (signal.aborted) return undefined;
      const partner = partnerOf(next, result, deps.store.listItems(runId));
      deps.store.setAnalysis(next.id, result.actions, result.note);
      if (partner) {
        deps.store.setAnalysis(partner.item.id, partner.result.actions, partner.result.note);
      }
      failures = 0;
    } catch (err) {
      if (signal.aborted) return undefined;
      const reason = (err as Error).message;
      deps.store.setAnalysis(next.id, next.recommendation, `No recommendation: ${reason}`);
      if (++failures >= MAX_CONSECUTIVE_FAILURES) {
        return giveUp(`Stopped asking the model after ${failures} failures: ${reason}`);
      }
    }
    announce(deps, runId);
  }
  return undefined;
}

/** Lint every wiki into the run, then ask the model. Safe to repeat. */
export async function collectRun(deps: CurationDeps, runId: string): Promise<void> {
  const controller = new AbortController();
  inFlight.set(runId, controller);
  try {
    const { drafts, errors } = await collectDrafts(deps.registry, deps.isArchived);
    // Discarded while linting: add nothing.
    if (deps.store.getRun(runId)?.status !== 'collecting') return;
    for (const draft of drafts) deps.store.addItem(runId, draft, needsAnalysis(draft));
    announce(deps, runId);
    const stopped = await analyseRun(deps, runId, controller.signal);
    const problems = [...errors, ...(stopped ? [stopped] : [])];
    deps.store.setStatus(runId, ['collecting'], 'ready', problems.join('; ') || undefined);
  } catch (err) {
    deps.store.setStatus(runId, ['collecting'], 'failed', (err as Error).message);
  } finally {
    inFlight.delete(runId);
  }
  announce(deps, runId);
}

/** After a restart: finish collecting, or close a run that died while applying. */
export async function recoverRuns(deps: CurationDeps): Promise<void> {
  const run = deps.store.getOpenRun();
  if (run?.status === 'collecting') await collectRun(deps, run.id);
  if (run?.status === 'applying') {
    deps.store.setStatus(
      run.id,
      ['applying'],
      'failed',
      `Interrupted while applying. Backups are in each wiki under .trash/curation-${run.id}/.`,
    );
  }
}

export function startRunHandler(
  deps: CurationDeps,
  body: unknown,
): HandlerResult<{ run: CurationRun; collected: Promise<void> }> {
  const parsed = StartSchema.safeParse(body ?? {});
  if (!parsed.success) return fail(400, z.prettifyError(parsed.error));
  if (deps.store.getOpenRun()) return fail(409, 'A curation run is already open.');

  const threadId = randomUUID();
  const run = deps.store.createRun({ threadId, ...parsed.data });
  if (!run) return fail(409, 'A curation run is already open.');
  const title = `Wiki curation ${run.createdAt.slice(0, 10)}`;
  deps.threads.upsertThreadOnFirstMessage(threadId, title, 'curation');
  announce(deps, run.id);
  return ok({ run, collected: collectRun(deps, run.id) });
}

export function getOpenRunHandler(deps: CurationDeps): HandlerResult<RunView> {
  const run = deps.store.getOpenRun();
  return ok(run ? view(deps, run.id) : { run: null, items: [] });
}

function openForDecisions(deps: CurationDeps): CurationRun | null {
  const run = deps.store.getOpenRun();
  return run && run.status !== 'applying' ? run : null;
}

export function decideHandler(
  deps: CurationDeps,
  itemId: string,
  body: unknown,
): HandlerResult<CurationItem> {
  const run = openForDecisions(deps);
  if (!run) return fail(409, NO_RUN);
  const item = deps.store.getItem(itemId);
  if (!item || item.runId !== run.id) return fail(404, `Item "${itemId}" not found.`);
  const parsed = DecideSchema.safeParse(body);
  if (!parsed.success) return fail(400, z.prettifyError(parsed.error));

  const { decision } = parsed.data;
  if (decision?.kind === 'accept') {
    const problem = actionsProblem(item, decision.actions);
    if (problem) return fail(400, problem);
  }
  deps.store.setDecision(itemId, decision);
  return ok(deps.store.getItem(itemId)!);
}

/** Set many selections at once. Nothing is applied. */
export function bulkDecideHandler(deps: CurationDeps, body: unknown): HandlerResult<RunView> {
  const run = openForDecisions(deps);
  if (!run) return fail(409, NO_RUN);
  const parsed = BulkSchema.safeParse(body);
  if (!parsed.success) return fail(400, z.prettifyError(parsed.error));

  const { itemIds, decision } = parsed.data;
  const wanted = new Set(itemIds);
  for (const item of deps.store.listItems(run.id)) {
    if (!wanted.has(item.id)) continue;
    if (decision === 'clear') deps.store.setDecision(item.id, null);
    else if (decision === 'keep') deps.store.setDecision(item.id, { kind: 'keep' });
    else if (item.recommendation) {
      deps.store.setDecision(item.id, { kind: 'accept', actions: item.recommendation });
    }
  }
  return ok(view(deps, run.id));
}

export async function applyHandler(deps: CurationDeps): Promise<HandlerResult<RunView>> {
  const run = deps.store.getOpenRun();
  if (!run) return fail(409, NO_RUN);
  if (run.status !== 'ready') return fail(409, `The run is still ${run.status}.`);

  const accepted = acceptedItems(deps.store.listItems(run.id));
  const conflicts = findConflicts(accepted);
  if (conflicts.length) return fail(409, 'Some decisions conflict.', conflicts);
  if (!deps.store.setStatus(run.id, ['ready'], 'applying')) return fail(409, NO_RUN);
  announce(deps, run.id);

  try {
    const results = await applyAccepted(deps, run.id, accepted);
    for (const [itemId, result] of results) deps.store.setResult(itemId, result);
    deps.store.setStatus(run.id, ['applying'], 'applied');
  } catch (err) {
    // Each change records its own failure, so this is the backup or earlier:
    // nothing was written. Keep the run and its decisions.
    deps.store.setStatus(run.id, ['applying'], 'ready');
    announce(deps, run.id);
    return fail(409, `Nothing was applied: ${(err as Error).message}`);
  }
  announce(deps, run.id);
  return ok(view(deps, run.id));
}

export function discardHandler(deps: CurationDeps): HandlerResult<RunView> {
  const run = deps.store.getOpenRun();
  if (!run) return fail(409, NO_RUN);
  if (!deps.store.setStatus(run.id, ['collecting', 'ready'], 'discarded')) {
    return fail(409, 'The run is being applied.');
  }
  inFlight.get(run.id)?.abort();
  announce(deps, run.id);
  return ok(view(deps, run.id));
}

export interface ItemDetail {
  /** The page or source file as it is now; empty for an unregistered wiki. */
  content: string;
  frontmatter: Record<string, unknown>;
  taxonomy: string[];
}

export async function itemDetailHandler(
  deps: CurationDeps,
  itemId: string,
): Promise<HandlerResult<ItemDetail>> {
  const item = deps.store.getItem(itemId);
  if (!item) return fail(404, `Item "${itemId}" not found.`);
  if (item.targetKind === 'wiki') return ok({ content: '', frontmatter: {}, taxonomy: [] });
  try {
    const wiki = await deps.registry.load(item.wikiId);
    const { content, frontmatter } = await wiki.readPage(item.path);
    return ok({ content, frontmatter, taxonomy: wiki.tags() });
  } catch {
    return fail(404, `${item.path} is no longer there.`);
  }
}

export interface PageOption {
  wikiId: string;
  path: string;
  title: string;
}

/** Every page a link or a replacement can point at. */
export async function listPagesHandler(deps: CurationDeps): Promise<HandlerResult<PageOption[]>> {
  const out: PageOption[] = [];
  for (const { id } of deps.registry.list()) {
    if (deps.isArchived(id)) continue;
    const wiki = await deps.registry.load(id);
    for (const page of await wiki.listPages()) {
      out.push({ wikiId: id, path: page.filename, title: page.frontmatter.title || page.filename });
    }
  }
  return ok(out);
}
