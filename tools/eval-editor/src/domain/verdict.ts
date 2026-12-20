import { contentHash } from './hash.js';
import type { Capability, Eval, Report, ValidationFile } from './schemas.js';
import { validationStatus } from './reports.js';

// Turns one report into scores and a verdict. Pure; server-side because it needs contentHash.
//
// An eval passes only when every one of its trials passed (pass^k): the consistency a user
// actually experiences. A capability passes when the share of its passing evals reaches its
// threshold. Any failing Required capability makes the model Not compatible; failing only
// Recommended ones gives Compatible, with gaps. `dependsOn` is shown but never changes a result.

export type CellState = 'all' | 'some' | 'none';

export interface EvalCell {
  evalId: string;
  name: string;
  trials: boolean[];
  passedTrials: number;
  passed: boolean;
  state: CellState;
  failureCategory?: string;
  /** The eval's content differs from when this run happened. */
  changed: boolean;
}

export interface CapabilityRow {
  capability: Capability;
  cells: EvalCell[];
  /** Share of counted evals that passed, 0 to 1; null when none were counted ("not covered"). */
  score: number | null;
  passes: boolean | null;
  /** Assigned evals that have no result in this run. */
  notRun: string[];
  /** Evals left out of the score because validation marks them suspect. */
  excluded: string[];
  failedDependencies: string[];
}

export interface Verdict {
  kind: 'good' | 'warn' | 'crit';
  label: 'Compatible' | 'Compatible, with gaps' | 'Not compatible';
  requiredFailed: string[];
  recommendedFailed: string[];
  requiredNotCovered: string[];
  /** True when the run was cancelled or failed, or a Required capability was not covered. */
  provisional: boolean;
}

export interface VerdictInput {
  report: Report;
  evals: Eval[];
  capabilities: Capability[];
  ledger: ValidationFile;
}

export const evalPasses = (trials: boolean[]): boolean =>
  trials.length > 0 && trials.every(Boolean);

function cellFor(ev: Eval, result: Report['results'][number]): EvalCell {
  const passedTrials = result.trials.filter(Boolean).length;
  const passed = evalPasses(result.trials);
  return {
    evalId: ev.id,
    name: ev.name,
    trials: result.trials,
    passedTrials,
    passed,
    state: passed ? 'all' : passedTrials > 0 ? 'some' : 'none',
    ...(result.failureCategory ? { failureCategory: result.failureCategory } : {}),
    changed: result.evalHash !== undefined && result.evalHash !== contentHash(ev),
  };
}

export function capabilityRows(input: VerdictInput): CapabilityRow[] {
  const resultById = new Map(input.report.results.map((r) => [r.evalId, r]));
  const rows: CapabilityRow[] = input.capabilities.map((capability) => {
    const cells: EvalCell[] = [];
    const notRun: string[] = [];
    const excluded: string[] = [];
    for (const ev of input.evals.filter((e) => e.capability === capability.id)) {
      const result = resultById.get(ev.id);
      if (!result) {
        notRun.push(ev.id);
        continue;
      }
      if (validationStatus(ev, input.ledger) === 'suspect') {
        excluded.push(ev.id);
        continue;
      }
      cells.push(cellFor(ev, result));
    }
    const score = cells.length ? cells.filter((c) => c.passed).length / cells.length : null;
    return {
      capability,
      cells,
      score,
      passes: score === null ? null : score * 100 >= capability.threshold,
      notRun,
      excluded,
      failedDependencies: [],
    };
  });
  const failed = new Set(rows.filter((r) => r.passes === false).map((r) => r.capability.id));
  for (const row of rows)
    row.failedDependencies = row.capability.dependsOn.filter((id) => failed.has(id));
  return rows;
}

export function unassignedCells(input: Omit<VerdictInput, 'capabilities'>): EvalCell[] {
  const resultById = new Map(input.report.results.map((r) => [r.evalId, r]));
  return input.evals
    .filter((e) => !e.capability)
    .flatMap((ev) => {
      const result = resultById.get(ev.id);
      return result ? [cellFor(ev, result)] : [];
    });
}

export function modelVerdict(rows: CapabilityRow[], report: Report): Verdict {
  const failedIds = (required: boolean) =>
    rows
      .filter((r) => r.capability.required === required && r.passes === false)
      .map((r) => r.capability.id);
  const requiredFailed = failedIds(true);
  const recommendedFailed = failedIds(false);
  const requiredNotCovered = rows
    .filter((r) => r.capability.required && r.passes === null)
    .map((r) => r.capability.id);
  const kind = requiredFailed.length ? 'crit' : recommendedFailed.length ? 'warn' : 'good';
  return {
    kind,
    label:
      kind === 'crit' ? 'Not compatible' : kind === 'warn' ? 'Compatible, with gaps' : 'Compatible',
    requiredFailed,
    recommendedFailed,
    requiredNotCovered,
    provisional:
      (report.status !== undefined && report.status !== 'complete') ||
      requiredNotCovered.length > 0,
  };
}
