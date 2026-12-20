import type { Store } from '../domain/store.js';
import type { Capability, Eval } from '../domain/schemas.js';
import { evalToYaml } from '../domain/serialize.js';
import {
  applyDraftAction,
  draftToEval,
  emptyEvalDraft,
  evalDraftFromEntries,
  evalToDraft,
  type EvalDraft,
} from '../domain/draft.js';
import { lintDraft, type LintResult } from '../domain/lint.js';
import {
  resultsForEval,
  validationStatus,
  type RunRow,
  type ValidationState,
} from '../domain/reports.js';
import { isUnassigned, loadWorkspace, type InvalidEval } from './shared.js';

export interface EvalFilters {
  capability: string; // '' | capability id | '_unassigned'
  level: string; // '' | 'required' | 'recommended'
  polarity: string; // '' | 'call' | 'no-call'
  origin: string; // '' | origin kind
  q: string;
}

export interface EvalRow {
  eval: Eval;
  capability: { id: string; name: string; required: boolean } | null;
  polarity: 'call' | 'no-call';
  validation: ValidationState;
}
export interface EvalListView {
  filters: EvalFilters;
  rows: EvalRow[];
  invalid: InvalidEval[];
  total: number;
  capabilities: Capability[];
}

export async function listEvals(store: Store, filters: EvalFilters): Promise<EvalListView> {
  const ws = await loadWorkspace(store);
  const needle = filters.q.trim().toLowerCase();
  const all: EvalRow[] = ws.evals.map((ev) => {
    const cap = ws.capabilities.find((c) => c.id === ev.capability);
    return {
      eval: ev,
      capability: cap ? { id: cap.id, name: cap.name, required: cap.required } : null,
      polarity: ev.expect.shouldCall ? 'call' : 'no-call',
      validation: ws.validation[ev.id] ?? 'not-validated',
    };
  });
  const rows = all.filter((row) => {
    if (filters.capability === '_unassigned' && !isUnassigned(row.eval, ws.capabilities))
      return false;
    if (
      filters.capability &&
      filters.capability !== '_unassigned' &&
      row.capability?.id !== filters.capability
    )
      return false;
    if (filters.level === 'required' && row.capability?.required !== true) return false;
    if (filters.level === 'recommended' && row.capability?.required !== false) return false;
    if (filters.polarity && row.polarity !== filters.polarity) return false;
    if (filters.origin && row.eval.origin.kind !== filters.origin) return false;
    if (
      needle &&
      ![row.eval.id, row.eval.name, row.eval.expect.tool].some((t) =>
        t.toLowerCase().includes(needle),
      )
    )
      return false;
    return true;
  });
  return { filters, rows, invalid: ws.invalid, total: all.length, capabilities: ws.capabilities };
}

export interface SiblingRow {
  id: string;
  name: string;
  polarity: 'call' | 'no-call';
  validation: ValidationState;
}
export interface EvalEditorView {
  state: 'ok';
  isNew: boolean;
  originalId: string | null;
  draft: EvalDraft;
  errors: Record<string, string>;
  lint: LintResult;
  /** Exactly what would be written to disk, or null while the draft does not validate. */
  yaml: string | null;
  capabilities: { id: string; name: string; required: boolean }[];
  /** Level of the chosen capability, shown read-only (it belongs to the capability). */
  level: 'required' | 'recommended' | null;
  siblings: SiblingRow[];
  pastRuns: RunRow[];
  validation: ValidationState | null;
  /** Set when the file on disk does not load: its error and its text, so it can be fixed. */
  loadError: { message: string; text: string } | null;
  /** Credential-like text removed from an imported thread draft (kind and location only). */
  redactions: { kind: string; path: string }[];
  tab: 'checks' | 'yaml' | 'runs' | 'validation';
  clientData: {
    capabilities: { id: string; name: string; required: boolean }[];
    existingIds: string[];
    /** Every other eval, so the page can recompute siblings when the capability is changed. */
    otherEvals: Eval[];
    originalId: string | null;
  };
}
export type EvalEditorResult = EvalEditorView | { state: 'missing' };

const TABS = ['checks', 'yaml', 'runs', 'validation'] as const;

export async function evalEditor(
  store: Store,
  id: string | null,
  opts: {
    entries?: [string, string][];
    action?: string;
    errors?: Record<string, string>;
    tab?: string;
    /** A ready-made draft (an imported thread) shown unsaved, with what redaction removed. */
    draft?: EvalDraft;
    redactions?: { kind: string; path: string }[];
  } = {},
): Promise<EvalEditorResult> {
  const ws = await loadWorkspace(store);
  let loadError: EvalEditorView['loadError'] = null;
  let stored: Eval | null = null;
  let draft: EvalDraft;

  if (id !== null) {
    const file = await store.readEval(id);
    if (file.state === 'missing') return { state: 'missing' };
    if (file.state === 'invalid') loadError = { message: file.message, text: file.text };
    else stored = file.eval;
  }

  if (opts.entries) {
    draft = evalDraftFromEntries(opts.entries);
    if (opts.action) draft = applyDraftAction(draft, opts.action);
  } else if (opts.draft) {
    draft = opts.draft;
  } else if (stored) {
    draft = evalToDraft(stored);
  } else {
    draft = emptyEvalDraft();
    if (id) draft.id = id;
  }

  const siblingsEvals = ws.evals.filter(
    (e) => draft.capability && e.capability === draft.capability && e.id !== id,
  );
  const lint = lintDraft(draft, {
    capabilityIds: ws.capabilities.map((c) => c.id),
    existingIds: [...ws.evals.map((e) => e.id), ...ws.invalid.map((i) => i.id)].filter(
      (existing) => existing !== id,
    ),
    siblings: siblingsEvals,
  });
  const parsed = draftToEval(draft);
  const capability = ws.capabilities.find((c) => c.id === draft.capability);
  const requested = TABS.find((t) => t === opts.tab) ?? 'checks';

  return {
    state: 'ok',
    isNew: id === null,
    originalId: id,
    draft,
    errors: opts.errors ?? {},
    lint,
    yaml: parsed.ok ? evalToYaml(parsed.value) : null,
    capabilities: ws.capabilities.map((c) => ({ id: c.id, name: c.name, required: c.required })),
    level: capability ? (capability.required ? 'required' : 'recommended') : null,
    siblings: siblingsEvals.map((e) => ({
      id: e.id,
      name: e.name,
      polarity: e.expect.shouldCall ? 'call' : 'no-call',
      validation: validationStatus(e, ws.ledger),
    })),
    pastRuns: id ? resultsForEval(ws.reports, id) : [],
    validation: stored ? validationStatus(stored, ws.ledger) : null,
    loadError,
    redactions: opts.redactions ?? [],
    tab: requested,
    clientData: {
      capabilities: ws.capabilities.map((c) => ({ id: c.id, name: c.name, required: c.required })),
      existingIds: [...ws.evals.map((e) => e.id), ...ws.invalid.map((i) => i.id)].filter(
        (existing) => existing !== id,
      ),
      otherEvals: ws.evals.filter((e) => e.id !== id),
      originalId: id,
    },
  };
}

export type SaveEvalResult = { ok: true; id: string } | { ok: false; view: EvalEditorResult };

export async function saveEval(
  store: Store,
  originalId: string | null,
  entries: [string, string][],
): Promise<SaveEvalResult> {
  const draft = evalDraftFromEntries(entries);
  const parsed = draftToEval(draft);
  const view = await evalEditor(store, originalId, {
    entries,
    errors: parsed.ok ? {} : parsed.errors,
  });
  if (view.state !== 'ok') return { ok: false, view };
  // Critical lint blocks saving; warnings do not.
  if (!parsed.ok || view.lint.blocksSave) return { ok: false, view };

  const ev = parsed.value;
  await store.writeEval(ev);
  if (originalId !== null && originalId !== ev.id) await store.deleteEval(originalId);
  return { ok: true, id: ev.id };
}

export async function deleteEvalById(store: Store, id: string): Promise<void> {
  await store.deleteEval(id);
}

export const emptyFilters = (): EvalFilters => ({
  capability: '',
  level: '',
  polarity: '',
  origin: '',
  q: '',
});
