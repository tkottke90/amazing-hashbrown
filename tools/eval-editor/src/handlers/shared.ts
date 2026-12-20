import type { Store } from '../domain/store.js';
import type { Capability, Eval, Report, ValidationFile } from '../domain/schemas.js';
import { validationStatuses, type ValidationState } from '../domain/reports.js';

export interface InvalidEval {
  id: string;
  file: string;
  message: string;
}

export interface Workspace {
  capabilities: Capability[];
  evals: Eval[];
  invalid: InvalidEval[];
  reports: Report[];
  ledger: ValidationFile;
  validation: Record<string, ValidationState>;
}

export async function loadWorkspace(store: Store): Promise<Workspace> {
  const [capabilities, entries, reports, ledger] = await Promise.all([
    store.loadCapabilities(),
    store.listEvals(),
    store.listReports(),
    store.readValidation(),
  ]);
  const evals: Eval[] = [];
  const invalid: InvalidEval[] = [];
  for (const entry of entries) {
    if (entry.state === 'ok') evals.push(entry.eval);
    else invalid.push({ id: entry.id, file: entry.file, message: entry.message });
  }
  return {
    capabilities,
    evals,
    invalid,
    reports,
    ledger,
    validation: validationStatuses(evals, ledger),
  };
}

/** Evals whose capability is missing or points at a capability that does not exist. */
export const isUnassigned = (ev: Eval, capabilities: Capability[]) =>
  !ev.capability || !capabilities.some((c) => c.id === ev.capability);
