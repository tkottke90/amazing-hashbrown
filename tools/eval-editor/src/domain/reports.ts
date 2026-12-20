import { contentHash } from './hash.js';
import type { Eval, Report, ValidationFile } from './schemas.js';
import type { EvalValidation } from './capabilities.js';

export interface RunRow {
  runId: string;
  model: string;
  provider?: string;
  startedAt: string;
  passed: number;
  total: number;
  failureCategory?: string;
  transcript?: string;
}

/** Past runs for one eval, newest first. Reports are written by the runner (a later sub-project). */
export function resultsForEval(reports: Report[], evalId: string): RunRow[] {
  const rows: RunRow[] = [];
  for (const report of reports) {
    for (const result of report.results) {
      if (result.evalId !== evalId) continue;
      rows.push({
        runId: report.runId,
        model: report.model,
        ...(report.provider ? { provider: report.provider } : {}),
        startedAt: report.startedAt,
        passed: result.trials.filter(Boolean).length,
        total: result.trials.length,
        ...(result.failureCategory ? { failureCategory: result.failureCategory } : {}),
        ...(result.transcript ? { transcript: result.transcript } : {}),
      });
    }
  }
  return rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export type ValidationState = EvalValidation;

export function validationStatus(ev: Eval, ledger: ValidationFile): ValidationState {
  const entry = ledger.evals[ev.id];
  if (!entry) return 'not-validated';
  if (entry.hash !== contentHash(ev)) return 'stale';
  return entry.status;
}

export function validationStatuses(
  evals: Eval[],
  ledger: ValidationFile,
): Record<string, ValidationState> {
  return Object.fromEntries(evals.map((e) => [e.id, validationStatus(e, ledger)]));
}
