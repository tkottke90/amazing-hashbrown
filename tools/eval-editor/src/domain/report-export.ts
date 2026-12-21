import { stringify } from 'yaml';
import type { Eval, Report } from './schemas.js';
import type { CapabilityRow, EvalCell, Verdict } from './verdict.js';

// One self-contained YAML document for handing a run to a coding agent: the verdict, how each
// capability scored, and for every eval what it asked, what it expected and what happened, so the
// reader needs neither the UI nor the repo to understand a failure. Failing evals come first.

export interface ReportExportInput {
  report: Report;
  verdict: Verdict;
  rows: CapabilityRow[];
  unassigned: EvalCell[];
  evals: Eval[];
  dataChanged: boolean;
}

const HEADER = [
  'Compatibility run of one model against the harness evals.',
  'verdict: the overall answer. Required capabilities failing = "Not compatible".',
  'An eval passes only if every trial passed. evals[].lastFailingTrial is what the model did.',
  'evals[].expect says what a pass looks like; evals[].input is what the model was given.',
  'outcome: passed, flaky (some trials passed, some failed: a prompt or sampling problem) or failing',
  '(no trial passed: a capability gap). A trial with failureCategory model-error is a transport error.',
  'editedSinceRun: true means the eval was changed after this run, so its result may be stale.',
]
  .map((line) => `# ${line}`)
  .join('\n');

export function reportToAgentYaml(input: ReportExportInput): string {
  const { report, verdict, rows, unassigned, evals } = input;
  const evalById = new Map(evals.map((e) => [e.id, e]));
  const resultById = new Map(report.results.map((r) => [r.evalId, r]));
  const capabilityOf = new Map<string, string | undefined>();
  const cells = [...rows.flatMap((r) => r.cells), ...unassigned];
  for (const row of rows) for (const c of row.cells) capabilityOf.set(c.evalId, row.capability.id);

  const evalEntry = (cell: EvalCell) => {
    const ev = evalById.get(cell.evalId);
    const result = resultById.get(cell.evalId);
    return {
      id: cell.evalId,
      name: cell.name,
      ...(ev ? { purpose: ev.purpose } : {}),
      capability: capabilityOf.get(cell.evalId) ?? null,
      passed: cell.passed,
      outcome: cell.passed ? 'passed' : cell.passedTrials > 0 ? 'flaky' : 'failing',
      trials: { passed: cell.passedTrials, total: cell.trials.length, each: cell.trials },
      ...(cell.failureCategory ? { failureCategory: cell.failureCategory } : {}),
      editedSinceRun: cell.changed,
      ...(ev
        ? {
            input: ev.input.map((turn) =>
              turn.kind === 'user'
                ? { kind: 'user', text: turn.text }
                : { kind: 'tool', tool: turn.tool, args: turn.args, result: turn.result ?? null },
            ),
            expect: {
              tool: ev.expect.tool,
              shouldCall: ev.expect.shouldCall,
              argChecks: ev.expect.argChecks.map((c) => ({
                path: c.path,
                match: c.match,
                ...(c.value !== undefined ? { value: c.value } : {}),
              })),
            },
          }
        : {}),
      ...(result?.transcript ? { lastFailingTrial: result.transcript } : {}),
    };
  };

  const doc = {
    run: {
      id: report.runId,
      provider: report.provider ?? null,
      model: report.model,
      status: report.status ?? 'complete',
      startedAt: report.startedAt,
      ...(report.finishedAt ? { finishedAt: report.finishedAt } : {}),
      ...(report.sampling ? { sampling: report.sampling } : {}),
      ...(report.harness ? { harnessSha: report.harness.sha } : {}),
      dataEditedSinceRun: input.dataChanged,
    },
    verdict: {
      label: verdict.label,
      provisional: verdict.provisional,
      requiredFailing: verdict.requiredFailed,
      recommendedFailing: verdict.recommendedFailed,
      requiredNotCovered: verdict.requiredNotCovered,
    },
    capabilities: rows.map((row) => ({
      id: row.capability.id,
      name: row.capability.name,
      level: row.capability.required ? 'required' : 'recommended',
      thresholdPercent: row.capability.threshold,
      scorePercent: row.score === null ? null : Math.round(row.score * 100),
      passes: row.passes,
      evals: row.cells.map((c) => c.evalId),
      ...(row.notRun.length ? { notRun: row.notRun } : {}),
      ...(row.excluded.length ? { leftOutAsSuspect: row.excluded } : {}),
    })),
    // Failing evals first so an agent reading the top of the file sees the problems.
    evals: [...cells].sort((a, b) => Number(a.passed) - Number(b.passed)).map(evalEntry),
  };
  return `${HEADER}\n${stringify(doc, { lineWidth: 0 })}`;
}
