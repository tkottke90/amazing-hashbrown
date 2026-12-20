import { expect } from 'chai';
import { compareReports } from './compare.js';
import type { Report } from './schemas.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const report = (runId: string, results: Report['results']): Report => ({
  runId,
  model: runId,
  startedAt: 's',
  results,
});
const ledger = { evals: {} };

describe('compareReports', () => {
  const evals = [
    makeEval({ id: 'a', capability: 'c' }),
    makeEval({ id: 'b', capability: 'c' }),
    makeUnassignedEval({ id: 'free' }),
  ];
  const capabilities = [makeCapability({ id: 'c', threshold: 50 })];

  it(`shows each capability's score in both runs and the change ${TestTypes.UNIT}`, () => {
    const out = compareReports({
      a: report('A', [
        { evalId: 'a', trials: [true] },
        { evalId: 'b', trials: [false] },
      ]),
      b: report('B', [
        { evalId: 'a', trials: [true] },
        { evalId: 'b', trials: [true] },
      ]),
      evals,
      capabilities,
      ledger,
    });
    expect(out.capabilities[0]).to.deep.include({ scoreA: 0.5, scoreB: 1, delta: 0.5 });
  });

  it(`leaves the change empty when a capability was not covered in one run ${TestTypes.UNIT}`, () => {
    const out = compareReports({
      a: report('A', []),
      b: report('B', [{ evalId: 'a', trials: [true] }]),
      evals,
      capabilities,
      ledger,
    });
    expect(out.capabilities[0]?.delta).to.equal(null);
  });

  it(`lists evals whose pass or fail changed, in either direction ${TestTypes.UNIT}`, () => {
    const out = compareReports({
      a: report('A', [
        { evalId: 'a', trials: [true] },
        { evalId: 'b', trials: [false] },
      ]),
      b: report('B', [
        { evalId: 'a', trials: [false] },
        { evalId: 'b', trials: [true] },
      ]),
      evals,
      capabilities,
      ledger,
    });
    expect(out.changed.map((c) => [c.evalId, c.from, c.to])).to.deep.equal([
      ['a', true, false],
      ['b', false, true],
    ]);
  });

  it(`does not list evals that behaved the same ${TestTypes.UNIT}`, () => {
    const same = [{ evalId: 'a', trials: [true, true] }];
    const out = compareReports({
      a: report('A', same),
      b: report('B', same),
      evals,
      capabilities,
      ledger,
    });
    expect(out.changed).to.deep.equal([]);
  });

  it(`treats a flaky eval that still fails as unchanged ${TestTypes.UNIT}`, () => {
    const out = compareReports({
      a: report('A', [{ evalId: 'a', trials: [true, false] }]),
      b: report('B', [{ evalId: 'a', trials: [false, false] }]),
      evals,
      capabilities,
      ledger,
    });
    expect(out.changed).to.deep.equal([]);
  });

  it(`compares only evals present in both runs and lists the rest separately ${TestTypes.UNIT}`, () => {
    const out = compareReports({
      a: report('A', [{ evalId: 'a', trials: [true] }]),
      b: report('B', [{ evalId: 'b', trials: [true] }]),
      evals,
      capabilities,
      ledger,
    });
    expect(out.changed).to.deep.equal([]);
    expect([out.onlyInA, out.onlyInB]).to.deep.equal([['a'], ['b']]);
  });

  it(`includes unassigned evals in the changed list with no capability ${TestTypes.UNIT}`, () => {
    const out = compareReports({
      a: report('A', [{ evalId: 'free', trials: [true] }]),
      b: report('B', [{ evalId: 'free', trials: [false] }]),
      evals,
      capabilities,
      ledger,
    });
    expect(out.changed[0]).to.deep.include({ evalId: 'free', capabilityId: null });
  });

  it(`returns both verdicts ${TestTypes.UNIT}`, () => {
    const out = compareReports({
      a: report('A', [{ evalId: 'a', trials: [true] }]),
      b: report('B', [{ evalId: 'a', trials: [false] }]),
      evals: [makeEval({ id: 'a', capability: 'c' })],
      capabilities: [makeCapability({ id: 'c', required: true, threshold: 100 })],
      ledger,
    });
    expect([out.verdictA.kind, out.verdictB.kind]).to.deep.equal(['good', 'crit']);
  });
});
