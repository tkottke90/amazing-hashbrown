import { expect } from 'chai';
import { capabilityRows, modelVerdict, unassignedCells } from './verdict.js';
import { contentHash } from './hash.js';
import type { Report, ValidationFile } from './schemas.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const NO_LEDGER: ValidationFile = { evals: {} };

const report = (results: Report['results'], extra: Partial<Report> = {}): Report => ({
  runId: 'r',
  model: 'm',
  startedAt: 's',
  results,
  ...extra,
});

const evalIn = (id: string, capability: string) => makeEval({ id, capability });

describe('capabilityRows', () => {
  it(`counts an eval as passing only when every trial passed ${TestTypes.UNIT}`, () => {
    const rows = capabilityRows({
      report: report([
        { evalId: 'a', trials: [true, true, true] },
        { evalId: 'b', trials: [true, false, true] },
      ]),
      evals: [evalIn('a', 'c'), evalIn('b', 'c')],
      capabilities: [makeCapability({ id: 'c', threshold: 50 })],
      ledger: NO_LEDGER,
    });
    expect(rows[0]?.cells.map((c) => [c.evalId, c.state])).to.deep.equal([
      ['a', 'all'],
      ['b', 'some'],
    ]);
    expect(rows[0]?.score).to.equal(0.5);
  });

  it(`marks an eval with no passing trials as none ${TestTypes.UNIT}`, () => {
    const [row] = capabilityRows({
      report: report([{ evalId: 'a', trials: [false, false] }]),
      evals: [evalIn('a', 'c')],
      capabilities: [makeCapability({ id: 'c' })],
      ledger: NO_LEDGER,
    });
    expect(row?.cells[0]?.state).to.equal('none');
  });

  it(`passes a capability when its score is exactly at the threshold ${TestTypes.UNIT}`, () => {
    const [row] = capabilityRows({
      report: report([
        { evalId: 'a', trials: [true] },
        { evalId: 'b', trials: [false] },
      ]),
      evals: [evalIn('a', 'c'), evalIn('b', 'c')],
      capabilities: [makeCapability({ id: 'c', threshold: 50 })],
      ledger: NO_LEDGER,
    });
    expect(row?.passes).to.equal(true);
  });

  it(`fails a capability one eval short of the threshold ${TestTypes.UNIT}`, () => {
    const [row] = capabilityRows({
      report: report([
        { evalId: 'a', trials: [true] },
        { evalId: 'b', trials: [true] },
        { evalId: 'c', trials: [false] },
      ]),
      evals: [evalIn('a', 'k'), evalIn('b', 'k'), evalIn('c', 'k')],
      capabilities: [makeCapability({ id: 'k', threshold: 100 })],
      ledger: NO_LEDGER,
    });
    expect(row?.passes).to.equal(false);
  });

  it(`reports a capability with no evals in the run as not covered, neither passing nor failing ${TestTypes.UNIT}`, () => {
    const [row] = capabilityRows({
      report: report([]),
      evals: [evalIn('a', 'c')],
      capabilities: [makeCapability({ id: 'c' })],
      ledger: NO_LEDGER,
    });
    expect(row).to.deep.include({ score: null, passes: null });
    expect(row?.notRun).to.deep.equal(['a']);
  });

  it(`ignores report results for evals that no longer exist ${TestTypes.UNIT}`, () => {
    const [row] = capabilityRows({
      report: report([{ evalId: 'gone', trials: [false] }]),
      evals: [evalIn('a', 'c')],
      capabilities: [makeCapability({ id: 'c' })],
      ledger: NO_LEDGER,
    });
    expect(row?.cells).to.deep.equal([]);
  });

  it(`excludes evals the validation ledger marks suspect from the score ${TestTypes.UNIT}`, () => {
    const suspect = evalIn('b', 'c');
    const ledger: ValidationFile = {
      evals: { b: { status: 'suspect', hash: contentHash(suspect), checkedAt: 'x' } },
    };
    const [row] = capabilityRows({
      report: report([
        { evalId: 'a', trials: [true] },
        { evalId: 'b', trials: [false] },
      ]),
      evals: [evalIn('a', 'c'), suspect],
      capabilities: [makeCapability({ id: 'c', threshold: 100 })],
      ledger,
    });
    expect(row?.passes).to.equal(true);
    expect(row?.excluded).to.deep.equal(['b']);
  });

  it(`flags an eval whose content has changed since the run ${TestTypes.UNIT}`, () => {
    const current = evalIn('a', 'c');
    const [row] = capabilityRows({
      report: report([{ evalId: 'a', trials: [true], evalHash: 'old-hash' }]),
      evals: [current],
      capabilities: [makeCapability({ id: 'c' })],
      ledger: NO_LEDGER,
    });
    expect(row?.cells[0]?.changed).to.equal(true);
  });

  it(`does not flag an eval whose content is unchanged ${TestTypes.UNIT}`, () => {
    const current = evalIn('a', 'c');
    const [row] = capabilityRows({
      report: report([{ evalId: 'a', trials: [true], evalHash: contentHash(current) }]),
      evals: [current],
      capabilities: [makeCapability({ id: 'c' })],
      ledger: NO_LEDGER,
    });
    expect(row?.cells[0]?.changed).to.equal(false);
  });

  it(`names the dependencies that failed without changing the capability's own result ${TestTypes.UNIT}`, () => {
    const rows = capabilityRows({
      report: report([
        { evalId: 'a', trials: [false] },
        { evalId: 'b', trials: [true] },
      ]),
      evals: [evalIn('a', 'base'), evalIn('b', 'top')],
      capabilities: [
        makeCapability({ id: 'base' }),
        makeCapability({ id: 'top', dependsOn: ['base'] }),
      ],
      ledger: NO_LEDGER,
    });
    expect(rows[1]?.passes).to.equal(true);
    expect(rows[1]?.failedDependencies).to.deep.equal(['base']);
  });
});

describe('modelVerdict', () => {
  const rows = (spec: Array<[boolean, boolean | null]>) =>
    spec.map(([required, passes], i) => ({
      capability: makeCapability({ id: `c${i}`, required }),
      cells: [],
      score: passes === null ? null : passes ? 1 : 0,
      passes,
      notRun: [],
      excluded: [],
      failedDependencies: [],
    }));

  it(`is Compatible when every capability passes ${TestTypes.UNIT}`, () => {
    expect(
      modelVerdict(
        rows([
          [true, true],
          [false, true],
        ]),
        report([]),
      ).kind,
    ).to.equal('good');
  });

  it(`is Compatible, with gaps when only a Recommended capability fails ${TestTypes.UNIT}`, () => {
    const verdict = modelVerdict(
      rows([
        [true, true],
        [false, false],
      ]),
      report([]),
    );
    expect(verdict.kind).to.equal('warn');
    expect(verdict.label).to.equal('Compatible, with gaps');
  });

  it(`is Not compatible when any Required capability fails, whatever else passes ${TestTypes.UNIT}`, () => {
    const verdict = modelVerdict(
      rows([
        [true, false],
        [true, true],
        [false, true],
      ]),
      report([]),
    );
    expect(verdict.kind).to.equal('crit');
    expect(verdict.label).to.equal('Not compatible');
  });

  it(`lists which Required and Recommended capabilities failed ${TestTypes.UNIT}`, () => {
    const verdict = modelVerdict(
      rows([
        [true, false],
        [false, false],
      ]),
      report([]),
    );
    expect([verdict.requiredFailed, verdict.recommendedFailed]).to.deep.equal([['c0'], ['c1']]);
  });

  it(`marks the verdict provisional when a Required capability was not covered ${TestTypes.UNIT}`, () => {
    const verdict = modelVerdict(
      rows([
        [true, null],
        [false, true],
      ]),
      report([]),
    );
    expect(verdict.provisional).to.equal(true);
    expect(verdict.kind).to.equal('good');
  });

  it(`marks the verdict provisional for a cancelled run ${TestTypes.UNIT}`, () => {
    const verdict = modelVerdict(rows([[true, true]]), report([], { status: 'cancelled' }));
    expect(verdict.provisional).to.equal(true);
  });

  it(`is not provisional for a complete run that covered everything ${TestTypes.UNIT}`, () => {
    expect(modelVerdict(rows([[true, true]]), report([])).provisional).to.equal(false);
  });
});

describe('unassignedCells', () => {
  it(`lists run results for evals with no capability, outside any score ${TestTypes.UNIT}`, () => {
    const cells = unassignedCells({
      report: report([
        { evalId: 'free', trials: [true, false] },
        { evalId: 'a', trials: [true] },
      ]),
      evals: [makeUnassignedEval({ id: 'free' }), evalIn('a', 'c')],
      ledger: NO_LEDGER,
    });
    expect(cells.map((c) => [c.evalId, c.state])).to.deep.equal([['free', 'some']]);
  });
});
