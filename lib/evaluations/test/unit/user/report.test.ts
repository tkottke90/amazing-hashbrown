import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { CAPABILITY_IDS, type CapabilityId } from '../../../src/user/catalog-values.js';
import {
  buildLeaderboard,
  compareReports,
  deriveReport,
  groupRunsBySetupKey,
  regressionCallout,
  type CapabilityCatalog,
  type RunRecord,
  type TrialRecord,
} from '../../../src/user/report.js';
import type { CandidateIdentity } from '../../../src/user/setup-key.js';

const candidate: CandidateIdentity = {
  provider: 'p',
  model: 'm',
  temperature: 0,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: null,
};

const catalog = Object.fromEntries(
  CAPABILITY_IDS.map((id) => [id, [`ev-${id}`]]),
) as CapabilityCatalog;

function trials(passed: number, failed: number, extra: Partial<TrialRecord> = {}): TrialRecord[] {
  return [
    ...Array.from({ length: passed }, (_, i) => ({
      scenarioId: `s${i}`,
      trialNumber: 1,
      result: 'passed' as const,
      ...extra,
    })),
    ...Array.from({ length: failed }, (_, i) => ({
      scenarioId: `f${i}`,
      trialNumber: 1,
      result: 'failed' as const,
      ...extra,
    })),
  ];
}

function run(capability: CapabilityId, t: TrialRecord[], o: Partial<RunRecord> = {}): RunRecord {
  return {
    runId: `r-${capability}`,
    evaluationId: `ev-${capability}`,
    capability,
    candidate,
    judge: { provider: 'j', model: 'jm' },
    setupKey: 'sk1',
    skillContentHash: null,
    catalogVersion: 'v1',
    trialsPerScenario: 3,
    status: 'complete',
    startedAt: '2026-12-01T00:00:00Z',
    endedAt: '2026-12-01T01:00:00Z',
    trials: t,
    ...o,
  };
}

function fullRuns(
  rates: Partial<Record<CapabilityId, [number, number]>> = {},
  o: Partial<RunRecord> = {},
): RunRecord[] {
  return CAPABILITY_IDS.map((id) => {
    const [p, f] = rates[id] ?? [10, 0];
    return run(id, trials(p, f), o);
  });
}

describe('deriveReport', () => {
  it('throws when Runs have different Setup Keys [unit]', () => {
    assert.throws(() =>
      deriveReport(
        [run('calls_tools', []), run('writes_well', [], { setupKey: 'other' })],
        catalog,
      ),
    );
  });

  it('is complete with a Recommendation when every Capability has a complete Run [unit]', () => {
    const r = deriveReport(fullRuns(), catalog);
    assert.equal(r.complete, true);
    assert.equal(r.recommendation, 'full_agent');
    assert.ok(r.fitScore !== null);
  });

  it('gives no Recommendation while a Capability has no Run [unit]', () => {
    const r = deriveReport(fullRuns().slice(1), catalog);
    assert.equal(r.complete, false);
    assert.equal(r.recommendation, null);
    assert.equal(r.fitScore, null);
  });

  it('does not count a stopped Run toward a Verdict and marks the Report partial [unit]', () => {
    const runs = fullRuns();
    runs[0] = { ...runs[0]!, status: 'stopped' };
    const r = deriveReport(runs, catalog);
    assert.equal(r.complete, false);
    assert.ok(r.partialReasons.includes('stopped'));
  });

  it('marks an interrupted Run as partial [unit]', () => {
    const runs = fullRuns();
    runs[1] = { ...runs[1]!, status: 'interrupted' };
    assert.ok(deriveReport(runs, catalog).partialReasons.includes('interrupted'));
  });

  it('flags a missing Judge when Trials went unscored [unit]', () => {
    const r = deriveReport(
      [
        run('writes_well', [{ scenarioId: 's', trialNumber: 1, result: 'unscored' }], {
          judge: null,
        }),
      ],
      catalog,
    );
    assert.ok(r.partialReasons.includes('no_judge'));
  });

  it('derives the weakest Pass Rate from pooled Trials [unit]', () => {
    const r = deriveReport(fullRuns({ chains_tools: [3, 7] }), catalog);
    assert.equal(r.capabilities?.chains_tools.passRate, 0.3);
    assert.equal(r.capabilities?.chains_tools.verdict, 'doesnt_work');
  });

  it('gives a Custom Evaluation its own Pass Rate but no Verdicts [unit]', () => {
    const r = deriveReport(
      [{ ...run('calls_tools', trials(2, 2)), capability: null, evaluationId: 'custom' }],
      catalog,
    );
    assert.equal(r.capabilities, null);
    assert.equal(r.recommendation, null);
    assert.equal(r.evaluations[0]?.passRate, 0.5);
  });

  it('sums cost and flags it incomplete when some Trials reported none [unit]', () => {
    const r = deriveReport(
      [
        run('calls_tools', [
          { scenarioId: 'a', trialNumber: 1, result: 'passed', costUsd: 0.5 },
          { scenarioId: 'b', trialNumber: 1, result: 'passed' },
        ]),
      ],
      catalog,
    );
    assert.equal(r.totalCostUsd, 0.5);
    assert.equal(r.costIncomplete, true);
  });

  it('reports null cost when no Trial reported any [unit]', () => {
    assert.equal(deriveReport([run('calls_tools', trials(1, 0))], catalog).totalCostUsd, null);
  });
});

describe('groupRunsBySetupKey', () => {
  it('splits Runs by Setup Key [unit]', () => {
    const groups = groupRunsBySetupKey([
      run('calls_tools', []),
      run('writes_well', [], { setupKey: 'b' }),
    ]);
    assert.equal(groups.length, 2);
  });
});

describe('buildLeaderboard', () => {
  it('shows one row per Candidate using the latest complete Report [unit]', () => {
    const older = deriveReport(fullRuns({}, { endedAt: '2026-12-01T01:00:00Z' }), catalog);
    const newer = deriveReport(
      fullRuns({}, { setupKey: 'sk2', endedAt: '2026-12-05T01:00:00Z' }),
      catalog,
    );
    const rows = buildLeaderboard([older, newer], 'v1');
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.report.setupKey, 'sk2');
  });

  it('does not let a newer partial Report replace a complete one [unit]', () => {
    const complete = deriveReport(fullRuns(), catalog);
    const partial = deriveReport(
      [run('calls_tools', trials(1, 0), { setupKey: 'sk2', endedAt: '2026-12-09T00:00:00Z' })],
      catalog,
    );
    const rows = buildLeaderboard([complete, partial], 'v1');
    assert.equal(rows[0]?.state, 'complete');
    assert.equal(rows[0]?.report.setupKey, 'sk1');
  });

  it('shows a partial-only Candidate as incomplete [unit]', () => {
    const partial = deriveReport([run('calls_tools', trials(1, 0))], catalog);
    assert.equal(buildLeaderboard([partial], 'v1')[0]?.state, 'incomplete');
  });

  it('tags older-catalog rows and sorts them after current ones [unit]', () => {
    const old = deriveReport(fullRuns({}, { catalogVersion: 'v0' }), catalog);
    const cur = deriveReport(
      fullRuns(
        {},
        { catalogVersion: 'v1', setupKey: 'x', candidate: { ...candidate, model: 'other' } },
      ),
      catalog,
    );
    const rows = buildLeaderboard([old, cur], 'v1');
    assert.equal(rows[0]?.olderCatalog, false);
    assert.equal(rows[1]?.olderCatalog, true);
  });

  it('leaves Custom Evaluation Reports off the Leaderboard [unit]', () => {
    const custom = deriveReport(
      [{ ...run('calls_tools', trials(1, 0)), capability: null }],
      catalog,
    );
    assert.equal(buildLeaderboard([custom], 'v1').length, 0);
  });
});

describe('regressionCallout', () => {
  const before = () => deriveReport(fullRuns({}, { endedAt: '2026-12-01T01:00:00Z' }), catalog);

  it('flags a Capability whose Verdict dropped and names the setup change [unit]', () => {
    const after = deriveReport(
      fullRuns(
        { calls_tools: [4, 6] },
        { setupKey: 'sk2', endedAt: '2026-12-05T01:00:00Z', trialsPerScenario: 5 },
      ),
      catalog,
    );
    const callout = regressionCallout(after, [before(), after]);
    assert.ok(callout);
    assert.equal(callout?.findings[0]?.capability, 'calls_tools');
    assert.ok(callout?.setupChanges.some((c) => c.field === 'trialsPerScenario'));
  });

  it('flags a Pass Rate fall over 10 points even inside the same band [unit]', () => {
    const after = deriveReport(
      fullRuns({ writes_well: [8, 2] }, { setupKey: 'sk2', endedAt: '2026-12-05T01:00:00Z' }),
      catalog,
    );
    const c = regressionCallout(after, [before(), after]);
    assert.deepEqual(c?.findings[0]?.reasons, ['verdict_dropped', 'pass_rate_fell']);
  });

  it('stays quiet for a small fall within the band [unit]', () => {
    const base = deriveReport(
      fullRuns({ writes_well: [20, 0] }, { endedAt: '2026-12-01T01:00:00Z' }),
      catalog,
    );
    const after = deriveReport(
      fullRuns({ writes_well: [19, 1] }, { setupKey: 'sk2', endedAt: '2026-12-05T01:00:00Z' }),
      catalog,
    );
    assert.equal(regressionCallout(after, [base, after]), null);
  });

  it('ignores earlier Reports with a different Judge or Catalog Version [unit]', () => {
    const after = deriveReport(
      fullRuns({ calls_tools: [1, 9] }, { setupKey: 'sk2', endedAt: '2026-12-05T01:00:00Z' }),
      catalog,
    );
    const otherJudge = deriveReport(
      fullRuns({}, { judge: { provider: 'x', model: 'y' }, setupKey: 'sk3' }),
      catalog,
    );
    const otherCatalog = deriveReport(
      fullRuns({}, { catalogVersion: 'v0', setupKey: 'sk4' }),
      catalog,
    );
    assert.equal(regressionCallout(after, [otherJudge, otherCatalog, after]), null);
  });

  it('returns null when the latest Report is not complete [unit]', () => {
    const partial = deriveReport([run('calls_tools', trials(0, 5), { setupKey: 'sk2' })], catalog);
    assert.equal(regressionCallout(partial, [before(), partial]), null);
  });
});

describe('compareReports', () => {
  it('reports per-Capability deltas and Fit Score delta [unit]', () => {
    const a = deriveReport(fullRuns(), catalog);
    const b = deriveReport(fullRuns({ writes_well: [5, 5] }, { setupKey: 'sk2' }), catalog);
    const c = compareReports(a, b);
    const w = c.capabilities.find((x) => x.capability === 'writes_well');
    assert.equal(w?.passRateDeltaPoints, -50);
    assert.equal(w?.verdictChanged, true);
    assert.ok((c.fitScore.delta ?? 0) < 0);
  });

  it('is not directly comparable across Judges or Catalog Versions but still compares [unit]', () => {
    const a = deriveReport(fullRuns(), catalog);
    const b = deriveReport(fullRuns({}, { setupKey: 'sk2', catalogVersion: 'v2' }), catalog);
    const c = compareReports(a, b);
    assert.equal(c.directlyComparable, false);
    assert.deepEqual(
      c.setupDifferences.map((d) => d.field),
      ['catalogVersion'],
    );
  });

  it('lists a changed sampling value as a setup difference [unit]', () => {
    const a = deriveReport(fullRuns(), catalog);
    const b = deriveReport(
      fullRuns({}, { setupKey: 'sk2', candidate: { ...candidate, temperature: 1 } }),
      catalog,
    );
    assert.deepEqual(
      compareReports(a, b).setupDifferences.map((d) => d.field),
      ['temperature'],
    );
  });
});

describe('Report duration', () => {
  const at = (
    runningAt: string | null,
    endedAt: string | null,
    status: RunRecord['status'] = 'complete',
  ) => ({
    startedAt: '2026-12-18T09:00:00Z',
    runningAt,
    endedAt,
    status,
  });

  it('sums active run time and leaves out time spent queued [unit]', () => {
    const report = deriveReport(
      [
        run('calls_tools', [], at('2026-12-18T10:00:00Z', '2026-12-18T10:10:00Z')),
        run('calls_tools', [], at('2026-12-18T10:30:00Z', '2026-12-18T10:35:00Z')),
      ],
      catalog,
    );
    assert.equal(report.durationMs, 15 * 60_000);
    assert.equal(report.durationApproximate, false);
    assert.equal(report.durationIncomplete, false);
  });

  it('is a minimum when a Run was interrupted, so its time is unknown [unit]', () => {
    const report = deriveReport(
      [
        run('calls_tools', [], at('2026-12-18T10:00:00Z', '2026-12-18T10:10:00Z')),
        run('calls_tools', [], at('2026-12-18T10:30:00Z', '2026-12-19T08:00:00Z', 'interrupted')),
      ],
      catalog,
    );
    assert.equal(report.durationMs, 10 * 60_000);
    assert.equal(report.durationIncomplete, true);
  });

  it('is approximate for Runs recorded before work start was tracked [unit]', () => {
    const oldRun = run(
      'calls_tools',
      [{ scenarioId: 's', trialNumber: 1, result: 'passed' }],
      at(null, '2026-12-18T09:20:00Z'),
    );
    const report = deriveReport([oldRun], catalog);
    assert.equal(report.durationMs, 20 * 60_000);
    assert.equal(report.durationApproximate, true);
  });
});
