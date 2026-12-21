import { expect } from 'chai';
import { parse } from 'yaml';
import { compareView, reportExport, reportList, reportView } from './reports.js';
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

// The exported document, read back loosely: the test asserts on the fields it cares about.
type Doc = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('reportExport', () => {
  it(`puts the verdict, the failing eval's definition and its transcript in one document ${TestTypes.UNIT}`, async () => {
    const store = await seeded(
      report('r1', false, {
        provider: 'p',
        results: [
          {
            evalId: 'a',
            trials: [true, false],
            failureCategory: 'wrong_tool',
            transcript: 'Called: x',
          },
        ],
      }),
    );
    const out = await reportExport(store, 'r1');
    expect(out?.filename).to.equal('r1.yaml');
    const doc = parse(out?.yaml ?? '') as Doc;
    expect(doc['run']).to.include({ id: 'r1', provider: 'p', model: 'm', status: 'complete' });
    expect(doc['verdict']).to.include({ label: 'Not compatible', provisional: false });
    expect(doc['capabilities'][0]).to.include({
      id: 'c',
      level: 'required',
      scorePercent: 0,
      passes: false,
    });
    const entry = doc['evals'][0];
    expect(entry).to.include({
      id: 'a',
      passed: false,
      failureCategory: 'wrong_tool',
      lastFailingTrial: 'Called: x',
    });
    expect(entry.trials).to.deep.equal({ passed: 1, total: 2, each: [true, false] });
    expect(entry.input[0]).to.include({ kind: 'user' });
    expect(entry.expect).to.have.property('tool');
  });

  it(`lists failing evals before passing ones ${TestTypes.UNIT}`, async () => {
    const two = [makeEval({ id: 'a', capability: 'c' }), makeEval({ id: 'b', capability: 'c' })];
    const store = await seedStore({ capabilities, evals: two });
    await store.writeReport({
      runId: 'r2',
      model: 'm',
      startedAt: '2026-02-01T00:00:00Z',
      results: [
        { evalId: 'a', trials: [true] },
        { evalId: 'b', trials: [false] },
      ],
    });
    const doc = parse((await reportExport(store, 'r2'))?.yaml ?? '') as Doc;
    expect(doc['evals'].map((e: { id: string }) => e.id)).to.deep.equal(['b', 'a']);
  });

  it(`labels each eval passed, flaky or failing so a reader can tell noise from a gap ${TestTypes.UNIT}`, async () => {
    const three = ['a', 'b', 'c'].map((id) => makeEval({ id, capability: 'c' }));
    const store = await seedStore({ capabilities, evals: three });
    await store.writeReport({
      runId: 'r3',
      model: 'm',
      startedAt: '2026-02-01T00:00:00Z',
      results: [
        { evalId: 'a', trials: [true, true] },
        { evalId: 'b', trials: [true, false] },
        { evalId: 'c', trials: [false, false] },
      ],
    });
    const doc = parse((await reportExport(store, 'r3'))?.yaml ?? '') as Doc;
    const outcomes = Object.fromEntries(doc['evals'].map((e: Doc) => [e['id'], e['outcome']]));
    expect(outcomes).to.deep.equal({ a: 'passed', b: 'flaky', c: 'failing' });
  });

  it(`returns null for an unknown run or a path-escaping id ${TestTypes.UNIT}`, async () => {
    const store = await seeded(report('r1', true));
    expect(await reportExport(store, 'nope')).to.equal(null);
    expect(await reportExport(store, '../x')).to.equal(null);
  });
});
