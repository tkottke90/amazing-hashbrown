import { expect } from 'chai';
import { resultsForEval, validationStatus, validationStatuses } from './reports.js';
import { contentHash } from './hash.js';
import { makeEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';
import type { Report } from './schemas.js';

const report = (runId: string, startedAt: string, results: Report['results']): Report => ({
  runId,
  model: 'm',
  startedAt,
  results,
});

describe('resultsForEval', () => {
  it(`returns rows for the eval newest first with trials passed ${TestTypes.UNIT}`, () => {
    const reports = [
      report('new', '2026-02-01', [
        { evalId: 'x', trials: [true, true, false], failureCategory: 'wrong_tool' },
      ]),
      report('old', '2026-01-01', [{ evalId: 'x', trials: [true, true, true] }]),
    ];
    const rows = resultsForEval(reports, 'x');
    expect(rows.map((r) => [r.runId, r.passed, r.total])).to.deep.equal([
      ['new', 2, 3],
      ['old', 3, 3],
    ]);
    expect(rows[0]?.failureCategory).to.equal('wrong_tool');
  });

  it(`ignores reports and results for other evals ${TestTypes.UNIT}`, () => {
    const reports = [report('r', '2026-01-01', [{ evalId: 'other', trials: [true] }])];
    expect(resultsForEval(reports, 'x')).to.deep.equal([]);
  });

  it(`returns nothing when there are no reports yet ${TestTypes.UNIT}`, () => {
    expect(resultsForEval([], 'x')).to.deep.equal([]);
  });
});

describe('validationStatus', () => {
  const ev = makeEval();

  it(`is valid when the ledger hash matches the current content ${TestTypes.UNIT}`, () => {
    const ledger = {
      evals: { [ev.id]: { status: 'valid' as const, hash: contentHash(ev), checkedAt: 'x' } },
    };
    expect(validationStatus(ev, ledger)).to.equal('valid');
  });

  it(`goes stale once the eval is edited after validation ${TestTypes.UNIT}`, () => {
    const ledger = {
      evals: { [ev.id]: { status: 'valid' as const, hash: contentHash(ev), checkedAt: 'x' } },
    };
    expect(validationStatus({ ...ev, purpose: 'changed since' }, ledger)).to.equal('stale');
  });

  it(`is not-validated when the ledger has no entry ${TestTypes.UNIT}`, () => {
    expect(validationStatus(ev, { evals: {} })).to.equal('not-validated');
  });

  it(`reports a suspect result as not valid ${TestTypes.UNIT}`, () => {
    const ledger = {
      evals: { [ev.id]: { status: 'suspect' as const, hash: contentHash(ev), checkedAt: 'x' } },
    };
    expect(validationStatus(ev, ledger)).to.equal('suspect');
  });

  it(`maps a whole list to a status per id ${TestTypes.UNIT}`, () => {
    expect(validationStatuses([ev], { evals: {} })).to.deep.equal({ [ev.id]: 'not-validated' });
  });
});
