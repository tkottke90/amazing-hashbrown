import { expect } from 'chai';
import { compareView, reportList, reportView } from './reports.js';
import { computeDataHash } from '../runner/report.js';
import { seedStore } from '../test-support/seed.js';
import { makeCapability, makeEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';
import type { Report } from '../domain/schemas.js';

const capabilities = [makeCapability({ id: 'c', threshold: 100 })];
const evals = [makeEval({ id: 'a', capability: 'c' })];
const report = (runId: string, passed: boolean, extra: Partial<Report> = {}): Report => ({
  runId,
  model: 'm',
  startedAt: runId === 'old' ? '2026-01-01T00:00:00Z' : '2026-02-01T00:00:00Z',
  results: [{ evalId: 'a', trials: [passed] }],
  ...extra,
});

async function seeded(...reports: Report[]) {
  const store = await seedStore({ capabilities, evals });
  for (const r of reports) await store.writeReport(r);
  return store;
}

describe('reportList', () => {
  it(`lists the newest run first with its verdict ${TestTypes.UNIT}`, async () => {
    const store = await seeded(report('old', true), report('new', false));
    const rows = await reportList(store);
    expect(rows.map((r) => [r.report.runId, r.verdict.label])).to.deep.equal([
      ['new', 'Not compatible'],
      ['old', 'Compatible'],
    ]);
  });
});

describe('reportView', () => {
  it(`returns the verdict and per-capability rows ${TestTypes.UNIT}`, async () => {
    const view = await reportView(await seeded(report('old', true)), 'old');
    expect(view?.verdict.label).to.equal('Compatible');
    expect(view?.rows[0]?.score).to.equal(1);
  });

  it(`returns null for an unknown run or a path-escaping id ${TestTypes.UNIT}`, async () => {
    const store = await seeded(report('old', true));
    expect(await reportView(store, 'nope')).to.equal(null);
    expect(await reportView(store, '../x')).to.equal(null);
  });

  it(`flags data edited after the run ${TestTypes.UNIT}`, async () => {
    const store = await seeded(report('old', true, { dataHash: 'stale' }));
    expect((await reportView(store, 'old'))?.dataChanged).to.equal(true);
  });

  it(`does not flag data that is unchanged ${TestTypes.UNIT}`, async () => {
    const dataHash = computeDataHash(evals, capabilities);
    const store = await seeded(report('old', true, { dataHash }));
    expect((await reportView(store, 'old'))?.dataChanged).to.equal(false);
  });

  it(`does not flag a run that recorded no data hash ${TestTypes.UNIT}`, async () => {
    expect((await reportView(await seeded(report('old', true)), 'old'))?.dataChanged).to.equal(
      false,
    );
  });
});

describe('compareView', () => {
  it(`compares two runs ${TestTypes.UNIT}`, async () => {
    const result = await compareView(
      await seeded(report('old', true), report('new', false)),
      'old',
      'new',
    );
    expect(result.ok && result.comparison.changed.map((c) => c.evalId)).to.deep.equal(['a']);
  });

  it(`asks for two runs when one is missing, offering the choices ${TestTypes.UNIT}`, async () => {
    const result = await compareView(await seeded(report('old', true)), 'old', 'nope');
    expect(result.ok).to.equal(false);
    if (!result.ok) expect(result.options.map((r) => r.runId)).to.deep.equal(['old']);
  });

  it(`refuses to compare a run with itself ${TestTypes.UNIT}`, async () => {
    const result = await compareView(await seeded(report('old', true)), 'old', 'old');
    expect(result.ok).to.equal(false);
  });
});
