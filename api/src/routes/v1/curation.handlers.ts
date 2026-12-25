// Express-free logic behind /api/v1/curation.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AppBroadcastEvent } from '@tkottke90/llm-common-types/chat';
import type { WikiRegistry } from '@tkottke90/llm-wiki';
import {
  analyseItem,
  directItem,
  needsAnalysis,
  partnerOf,
  withoutSettled,
  type StructuredInvoke,
} from '../../agents/curation-analyzer.js';
import {
  actionsProblem,
  DecisionSchema,
  PageRefSchema,
  type CurationAction,
  type Instructions,
} from '../../services/curation-actions.js';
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
  /** Instructions are being drafted. Held in memory: a restart just stops it. */
  drafting: boolean;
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
  return {
    run: deps.store.getRun(runId),
    items: deps.store.listItems(runId),
    drafting: drafting.has(runId),
  };
}

// A model that is down would otherwise be asked about every item in turn.
const MAX_CONSECUTIVE_FAILURES = 3;

// Runs with a drafting pass going.
const drafting = new Set<string>();

// Lets Discard cancel the calls in flight.
const inFlight = new Map<string, Set<AbortController>>();

function track(runId: string): { controller: AbortController; done: () => void } {
  const controller = new AbortController();
  const calls = inFlight.get(runId) ?? new Set();
  inFlight.set(runId, calls.add(controller));
  return {
    controller,
    done: () => {
      calls.delete(controller);
      if (!calls.size) inFlight.delete(runId);
    },
  };
}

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
      deps.store.setAnalysis(next.id, result.actions, result.note, result.suggestions);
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
  const { controller, done } = track(runId);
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
    done();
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
  return ok(run ? view(deps, run.id) : { run: null, items: [], drafting: false });
}

function openForDecisions(deps: CurationDeps): CurationRun | null {
  const run = deps.store.getOpenRun();
  return run && run.status !== 'applying' ? run : null;
}

/** Why a chosen move has nowhere to go, or null. */
function moveProblem(
  deps: CurationDeps,
  item: CurationItem,
  actions: CurationAction[],
): string | null {
  for (const action of actions) {
    if (action.type !== 'move') continue;
    if (action.to === item.wikiId) return 'The page is already in that wiki.';
    if (!deps.registry.list().some((w) => w.id === action.to)) {
      return `There is no wiki "${action.to}".`;
    }
    if (deps.isArchived(action.to)) return `The wiki "${action.to}" is archived.`;
  }
  return null;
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
    if (decision.instructions && item.targetKind !== 'page') {
      return fail(400, 'Only a page can be given an instruction.');
    }
    const drafted = decision.instructions?.draft?.actions ?? [];
    const problem =
      actionsProblem(item, [...decision.actions, ...drafted]) ??
      moveProblem(deps, item, decision.actions);
    if (problem) return fail(400, problem);
  }
  deps.store.setDecision(itemId, decision);
  return ok(deps.store.getItem(itemId)!);
}

const hasInstructions = (item: CurationItem) =>
  item.decision?.kind === 'accept' && Boolean(item.decision.instructions);

const hasDeferrals = (item: CurationItem) =>
  item.decision?.kind === 'accept' && Boolean(item.decision.deferred?.length);

/** Set many selections at once. Nothing is applied. */
export function bulkDecideHandler(deps: CurationDeps, body: unknown): HandlerResult<RunView> {
  const run = openForDecisions(deps);
  if (!run) return fail(409, NO_RUN);
  const parsed = BulkSchema.safeParse(body);
  if (!parsed.success) return fail(400, z.prettifyError(parsed.error));

  const { itemIds, decision } = parsed.data;
  const wanted = new Set(itemIds);
  for (const item of deps.store.listItems(run.id)) {
    // A bulk choice must not throw away something the user typed or set aside.
    if (!wanted.has(item.id) || hasInstructions(item) || hasDeferrals(item)) continue;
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

  const items = deps.store.listItems(run.id);
  const waiting = items.filter(hasInstructions).length;
  if (waiting) return fail(409, `${waiting} pages have instructions to draft or review.`);
  const accepted = acceptedItems(items);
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
  for (const call of inFlight.get(run.id) ?? []) call.abort();
  announce(deps, run.id);
  return ok(view(deps, run.id));
}

/** Add a page lint said nothing about, to decide on by hand or by direction. */
export async function addPageHandler(
  deps: CurationDeps,
  body: unknown,
): Promise<HandlerResult<CurationItem>> {
  const run = openForDecisions(deps);
  if (!run) return fail(409, NO_RUN);
  const parsed = PageRefSchema.safeParse(body);
  if (!parsed.success) return fail(400, z.prettifyError(parsed.error));

  const { wikiId, path } = parsed.data;
  const known = deps.registry.list().some((w) => w.id === wikiId);
  if (!known || deps.isArchived(wikiId)) return fail(404, `Wiki "${wikiId}" is not available.`);
  const contentHash = await (await deps.registry.load(wikiId)).pageHash(path);
  if (contentHash === null) return fail(404, `${path} is not there.`);

  const find = () =>
    deps.store.listItems(run.id).find((i) => i.wikiId === wikiId && i.path === path);
  if (find()) return fail(409, `${path} is already in this run.`);
  deps.store.addItem(run.id, {
    wikiId,
    targetKind: 'page',
    path,
    contentHash,
    findings: [],
    recommendation: null,
  });
  announce(deps, run.id);
  return ok(find()!);
}

/** The item's instructions, when they have no draft yet. */
function pendingInstructions(item: CurationItem | null) {
  if (item?.decision?.kind !== 'accept') return null;
  const { instructions } = item.decision;
  return instructions && !instructions.draft ? { ...item.decision, instructions } : null;
}

/** Record what one attempt produced, unless the instructions changed meanwhile. */
function saveAttempt(
  deps: CurationDeps,
  runId: string,
  itemId: string,
  texts: string[],
  attempt: Pick<Instructions, 'draft' | 'error'>,
): void {
  if (openForDecisions(deps)?.id !== runId) return;
  const now = pendingInstructions(deps.store.getItem(itemId));
  if (!now || JSON.stringify(now.instructions.texts) !== JSON.stringify(texts)) return;
  deps.store.setDecision(itemId, { ...now, instructions: { texts, ...attempt } });
}

async function draftPages(
  deps: CurationDeps,
  runId: string,
  invoke: StructuredInvoke,
): Promise<void> {
  const { controller, done } = track(runId);
  let failures = 0;
  let gaveUp = '';
  try {
    for (const { id } of deps.store.listItems(runId).filter(pendingInstructions)) {
      const item = deps.store.getItem(id);
      const pending = pendingInstructions(item);
      if (!item || !pending || openForDecisions(deps)?.id !== runId) continue;
      const { texts } = pending.instructions;
      if (gaveUp) {
        saveAttempt(deps, runId, id, texts, { error: gaveUp });
        continue;
      }
      const edited = pending.actions.find((a) => a.type === 'replace_content');
      try {
        const result = await directItem(
          invoke,
          deps.registry,
          deps.isArchived,
          item,
          { texts, body: edited?.type === 'replace_content' ? edited.body : undefined },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        saveAttempt(
          deps,
          runId,
          id,
          texts,
          result.actions?.length
            ? { draft: { actions: result.actions, note: result.note } }
            : { error: `The agent proposed nothing: ${result.note}` },
        );
        failures = 0;
      } catch (err) {
        if (controller.signal.aborted) return;
        const reason = (err as Error).message;
        saveAttempt(deps, runId, id, texts, { error: reason });
        if (++failures >= MAX_CONSECUTIVE_FAILURES) {
          gaveUp = `Stopped asking the model after ${failures} failures: ${reason}`;
        }
      }
      announce(deps, runId);
    }
  } finally {
    done();
    drafting.delete(runId);
    announce(deps, runId);
  }
}

/** Start drafting every pending instruction. Nothing is written to a wiki. */
export function draftHandler(
  deps: CurationDeps,
): HandlerResult<{ view: RunView; drafted: Promise<void> }> {
  const run = deps.store.getOpenRun();
  if (!run) return fail(409, NO_RUN);
  if (run.status !== 'ready') return fail(409, `The run is still ${run.status}.`);
  if (drafting.has(run.id)) return fail(409, 'Drafting is already going.');
  if (!deps.store.listItems(run.id).some(pendingInstructions)) {
    return fail(409, 'No instruction is waiting to be drafted.');
  }
  if (!deps.createInvoker) return fail(409, 'No model is available.');
  let invoke: StructuredInvoke;
  try {
    invoke = deps.createInvoker(run);
  } catch (err) {
    return fail(409, `No model is available: ${(err as Error).message}`);
  }
  drafting.add(run.id);
  announce(deps, run.id);
  const started = view(deps, run.id);
  return ok({ view: started, drafted: draftPages(deps, run.id, invoke) });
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

export interface MoveTarget {
  wikiId: string;
  /** Tags on the page that the wiki does not list. */
  unknownTags: string[];
  /** Why the page cannot go there, or null. */
  problem: string | null;
}

/** Where a page could be moved to, and what moving it there would involve. */
export async function moveTargetsHandler(
  deps: CurationDeps,
  itemId: string,
): Promise<HandlerResult<{ targets: MoveTarget[] }>> {
  const item = deps.store.getItem(itemId);
  if (!item) return fail(404, `Item "${itemId}" not found.`);
  if (item.targetKind !== 'page') return fail(400, 'Only a page can be moved.');
  const source = await deps.registry.load(item.wikiId);
  if ((await source.pageHash(item.path)) === null) {
    return fail(404, `${item.path} is no longer there.`);
  }
  const targets: MoveTarget[] = [];
  for (const { id } of deps.registry.list()) {
    if (id === item.wikiId || deps.isArchived(id)) continue;
    const wiki = await deps.registry.load(id);
    const page = await source.exportPage(item.path, id);
    const known = new Set(wiki.tags());
    targets.push({
      wikiId: id,
      unknownTags: page.tags.filter((tag) => !known.has(tag.toLowerCase())),
      problem: await wiki.importProblem(page),
    });
  }
  return ok({ targets });
}
