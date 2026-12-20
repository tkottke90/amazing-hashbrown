import type { Store } from '../domain/store.js';
import type { Capability, Eval } from '../domain/schemas.js';
import {
  blockedDependencies,
  canDelete,
  capabilityHealth,
  coverage,
  renameCapability,
  suggestCapability,
  wouldCreateCycle,
  type CapabilityCoverage,
  type Health,
} from '../domain/capabilities.js';
import {
  capabilityDraftFromEntries,
  capabilityToDraft,
  draftToCapability,
  type CapabilityDraft,
} from '../domain/draft.js';
import { isUnassigned, loadWorkspace } from './shared.js';

export interface CapabilityRow {
  capability: Capability;
  coverage: CapabilityCoverage;
  health: Health;
}
export interface CapabilityListView {
  required: CapabilityRow[];
  recommended: CapabilityRow[];
  unassigned: number;
  invalidEvals: number;
  totalEvals: number;
}

export async function listCapabilities(store: Store): Promise<CapabilityListView> {
  const ws = await loadWorkspace(store);
  const cov = coverage(ws.capabilities, ws.evals);
  const rows = ws.capabilities.map((capability) => ({
    capability,
    coverage: cov.byCapability[capability.id] as CapabilityCoverage,
    health: capabilityHealth(
      capability,
      ws.evals.filter((e) => e.capability === capability.id),
      ws.validation,
    ),
  }));
  return {
    required: rows.filter((r) => r.capability.required),
    recommended: rows.filter((r) => !r.capability.required),
    unassigned: cov.unassigned,
    invalidEvals: ws.invalid.length,
    totalEvals: ws.evals.length,
  };
}

export const newCapabilityDraft = (): CapabilityDraft => ({
  id: '',
  name: '',
  required: true,
  description: '',
  meaning: '',
  trials: '3',
  threshold: '100',
  minScenarios: '3',
  minShouldNotCall: '1',
  dependsOn: [],
});

export interface DependencyOption {
  id: string;
  name: string;
  checked: boolean;
  /** Choosing this would create a cycle (or it is the capability itself). */
  disabled: boolean;
}
export interface CapabilityEditorView {
  state: 'ok';
  isNew: boolean;
  originalId: string | null;
  draft: CapabilityDraft;
  errors: Record<string, string>;
  /** Shown above the form, e.g. why a delete was refused. */
  notice: string | null;
  assigned: Eval[];
  dependencyOptions: DependencyOption[];
  health: Health | null;
  /** Embedded as JSON for the page script, which re-runs the same rules live. */
  clientData: {
    capabilities: { id: string; name: string }[];
    assigned: Eval[];
    originalId: string | null;
    original: Capability | null;
  };
}
export type CapabilityEditorResult = CapabilityEditorView | { state: 'missing' };

export async function capabilityEditor(
  store: Store,
  id: string | null,
  override: { entries?: [string, string][]; errors?: Record<string, string>; notice?: string } = {},
): Promise<CapabilityEditorResult> {
  const ws = await loadWorkspace(store);
  const existing = id === null ? null : (ws.capabilities.find((c) => c.id === id) ?? null);
  if (id !== null && !existing) return { state: 'missing' };

  const draft = override.entries
    ? capabilityDraftFromEntries(override.entries)
    : existing
      ? capabilityToDraft(existing)
      : newCapabilityDraft();
  const blocked = id === null ? new Set<string>() : blockedDependencies(ws.capabilities, id);
  const assigned = id === null ? [] : ws.evals.filter((e) => e.capability === id);
  const parsed = draftToCapability(draft);

  return {
    state: 'ok',
    isNew: id === null,
    originalId: id,
    draft,
    errors: override.errors ?? {},
    notice: override.notice ?? null,
    assigned,
    dependencyOptions: ws.capabilities
      .filter((c) => c.id !== id)
      .map((c) => ({
        id: c.id,
        name: c.name,
        checked: draft.dependsOn.includes(c.id),
        disabled: blocked.has(c.id),
      })),
    health: parsed.ok ? capabilityHealth(parsed.value, assigned, ws.validation) : null,
    clientData: {
      capabilities: ws.capabilities.map((c) => ({ id: c.id, name: c.name })),
      assigned,
      originalId: id,
      original: existing,
    },
  };
}

export type SaveCapabilityResult =
  { ok: true; id: string; renamedEvals: number } | { ok: false; view: CapabilityEditorResult };

export async function saveCapability(
  store: Store,
  originalId: string | null,
  entries: [string, string][],
): Promise<SaveCapabilityResult> {
  const fail = async (errors: Record<string, string>): Promise<SaveCapabilityResult> => ({
    ok: false,
    view: await capabilityEditor(store, originalId, { entries, errors }),
  });

  const parsed = draftToCapability(capabilityDraftFromEntries(entries));
  if (!parsed.ok) return fail(parsed.errors);
  const next = parsed.value;

  const ws = await loadWorkspace(store);
  let { capabilities, evals } = ws;
  let changedEvalIds: string[] = [];

  const unknown = next.dependsOn.filter(
    (dep) => !capabilities.some((c) => c.id === dep) && dep !== originalId,
  );
  if (unknown.length) return fail({ dependsOn: `Unknown capability: ${unknown.join(', ')}` });

  if (originalId === null) {
    if (capabilities.some((c) => c.id === next.id))
      return fail({ id: `A capability with id "${next.id}" already exists` });
    capabilities = [...capabilities, next];
  } else {
    if (!capabilities.some((c) => c.id === originalId))
      return fail({ id: `No capability "${originalId}"` });
    const renamed = renameCapability({ capabilities, evals }, originalId, next.id);
    if (!renamed.ok) return fail({ id: renamed.error });
    capabilities = renamed.capabilities;
    evals = renamed.evals;
    changedEvalIds = renamed.changedEvalIds;
    if (wouldCreateCycle(capabilities, next.id, next.dependsOn)) {
      return fail({ dependsOn: 'That would create a dependency cycle' });
    }
    capabilities = capabilities.map((c) => (c.id === next.id ? next : c));
  }

  // Capabilities first: a failure after this leaves evals pointing at an old id (shown as unassigned),
  // never at a capability that was half-written.
  await store.saveCapabilities(capabilities);
  for (const id of changedEvalIds) {
    const ev = evals.find((e) => e.id === id);
    if (ev) await store.writeEval(ev);
  }
  return { ok: true, id: next.id, renamedEvals: changedEvalIds.length };
}

export type DeleteCapabilityResult = { ok: true } | { ok: false; message: string };

export async function deleteCapability(store: Store, id: string): Promise<DeleteCapabilityResult> {
  const ws = await loadWorkspace(store);
  if (!ws.capabilities.some((c) => c.id === id))
    return { ok: false, message: `No capability "${id}"` };
  const check = canDelete(ws, id);
  if (!check.ok) {
    const parts: string[] = [];
    if (check.evalIds.length)
      parts.push(
        `${check.evalIds.length} eval(s) are assigned to it (${check.evalIds.join(', ')})`,
      );
    if (check.dependents.length) parts.push(`it is a dependency of ${check.dependents.join(', ')}`);
    return {
      ok: false,
      message: `Cannot delete "${id}": ${parts.join('; ')}. Reassign or unassign them first.`,
    };
  }
  await store.saveCapabilities(ws.capabilities.filter((c) => c.id !== id));
  return { ok: true };
}

export interface PickerRow {
  eval: Eval;
  current: { id: string; name: string } | null;
  alreadyHere: boolean;
}
export interface AssignPickerView {
  capability: Capability;
  query: string;
  rows: PickerRow[];
}

export async function assignPicker(
  store: Store,
  capabilityId: string,
  query: string,
): Promise<AssignPickerView | null> {
  const ws = await loadWorkspace(store);
  const capability = ws.capabilities.find((c) => c.id === capabilityId);
  if (!capability) return null;
  const needle = query.trim().toLowerCase();
  const rows = ws.evals
    .filter(
      (e) => !needle || [e.id, e.name, e.expect.tool].some((t) => t.toLowerCase().includes(needle)),
    )
    .map((ev) => {
      const current = ws.capabilities.find((c) => c.id === ev.capability);
      return {
        eval: ev,
        current: current ? { id: current.id, name: current.name } : null,
        alreadyHere: ev.capability === capabilityId,
      };
    });
  return { capability, query, rows };
}

async function setCapability(
  store: Store,
  evals: Eval[],
  ids: string[],
  capability: string | undefined,
): Promise<number> {
  let changed = 0;
  for (const ev of evals) {
    if (!ids.includes(ev.id) || ev.capability === capability) continue;
    const next: Eval = { ...ev };
    if (capability) next.capability = capability;
    else delete next.capability;
    await store.writeEval(next);
    changed++;
  }
  return changed;
}

/** Moves the chosen evals into this capability. Additive: unchecked rows are left where they are. */
export async function assignEvals(
  store: Store,
  capabilityId: string,
  evalIds: string[],
): Promise<number> {
  const ws = await loadWorkspace(store);
  if (!ws.capabilities.some((c) => c.id === capabilityId)) return 0;
  return setCapability(store, ws.evals, evalIds, capabilityId);
}

export async function unassignEval(
  store: Store,
  capabilityId: string,
  evalId: string,
): Promise<number> {
  const ws = await loadWorkspace(store);
  const target = ws.evals.filter((e) => e.id === evalId && e.capability === capabilityId);
  return setCapability(store, target, [evalId], undefined);
}

export interface InboxRow {
  eval: Eval;
  suggestion: { id: string; name: string } | null;
}

export async function unassignedInbox(store: Store): Promise<InboxRow[]> {
  const ws = await loadWorkspace(store);
  return ws.evals
    .filter((e) => isUnassigned(e, ws.capabilities))
    .map((ev) => {
      const id = suggestCapability(ev, ws.capabilities, ws.evals);
      const cap = ws.capabilities.find((c) => c.id === id);
      return { eval: ev, suggestion: cap ? { id: cap.id, name: cap.name } : null };
    });
}

/** Accepts the suggestion for the given evals, or for every unassigned eval that has one. */
export async function acceptSuggestions(store: Store, evalIds: string[] | 'all'): Promise<number> {
  const ws = await loadWorkspace(store);
  let accepted = 0;
  for (const ev of ws.evals) {
    if (!isUnassigned(ev, ws.capabilities)) continue;
    if (evalIds !== 'all' && !evalIds.includes(ev.id)) continue;
    const suggestion = suggestCapability(ev, ws.capabilities, ws.evals);
    if (!suggestion) continue;
    await store.writeEval({ ...ev, capability: suggestion });
    accepted++;
  }
  return accepted;
}
