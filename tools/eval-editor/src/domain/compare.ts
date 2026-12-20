import type { Capability, Eval, Report, ValidationFile } from './schemas.js';
import { capabilityRows, evalPasses, modelVerdict, type Verdict } from './verdict.js';

export interface CapabilityDelta {
  capability: Capability;
  scoreA: number | null;
  scoreB: number | null;
  /** B minus A; null when either run did not cover the capability. */
  delta: number | null;
}

export interface ChangedEval {
  evalId: string;
  name: string;
  capabilityId: string | null;
  from: boolean;
  to: boolean;
}

export interface Comparison {
  capabilities: CapabilityDelta[];
  changed: ChangedEval[];
  /** Evals that exist today and have a result in only one of the runs. */
  onlyInA: string[];
  onlyInB: string[];
  verdictA: Verdict;
  verdictB: Verdict;
}

export function compareReports(input: {
  a: Report;
  b: Report;
  evals: Eval[];
  capabilities: Capability[];
  ledger: ValidationFile;
}): Comparison {
  const { a, b, evals, capabilities, ledger } = input;
  const rowsA = capabilityRows({ report: a, evals, capabilities, ledger });
  const rowsB = capabilityRows({ report: b, evals, capabilities, ledger });

  const resultsA = new Map(a.results.map((r) => [r.evalId, r]));
  const resultsB = new Map(b.results.map((r) => [r.evalId, r]));
  const changed: ChangedEval[] = [];
  const onlyInA: string[] = [];
  const onlyInB: string[] = [];
  for (const ev of evals) {
    const ra = resultsA.get(ev.id);
    const rb = resultsB.get(ev.id);
    if (ra && !rb) onlyInA.push(ev.id);
    else if (rb && !ra) onlyInB.push(ev.id);
    else if (ra && rb) {
      const from = evalPasses(ra.trials);
      const to = evalPasses(rb.trials);
      if (from !== to)
        changed.push({
          evalId: ev.id,
          name: ev.name,
          capabilityId: ev.capability ?? null,
          from,
          to,
        });
    }
  }

  return {
    capabilities: rowsA.map((row, i) => {
      const scoreB = rowsB[i]?.score ?? null;
      return {
        capability: row.capability,
        scoreA: row.score,
        scoreB,
        delta: row.score === null || scoreB === null ? null : scoreB - row.score,
      };
    }),
    changed,
    onlyInA,
    onlyInB,
    verdictA: modelVerdict(rowsA, a),
    verdictB: modelVerdict(rowsB, b),
  };
}
