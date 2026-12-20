import { expect } from 'chai';
import { buildReport, computeDataHash } from './report.js';
import type { TrialResult } from './run-loop.js';
import { makeCapability, makeEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const trial = (
  evalId: string,
  n: number,
  passed: boolean,
  extra: Partial<TrialResult> = {},
): TrialResult => ({
  evalId,
  trial: n,
  passed,
  startedAt: '2026-12-20T10:00:00.000Z',
  ...extra,
});

const meta = {
  runId: 'run-1',
  provider: 'ollama',
  model: 'gpt-oss:20b',
  startedAt: '2026-12-20T10:00:00.000Z',
  finishedAt: '2026-12-20T10:05:00.000Z',
  dataHash: 'h',
};

describe('buildReport', () => {
  it(`groups trials by eval in the order the evals were run ${TestTypes.UNIT}`, () => {
    const report = buildReport({
      ...meta,
      status: 'complete',
      expected: new Map([
        ['a', 2],
        ['b', 1],
      ]),
      trials: [trial('a', 1, true), trial('a', 2, false), trial('b', 1, true)],
    });
    expect(report.results.map((r) => [r.evalId, r.trials])).to.deep.equal([
      ['a', [true, false]],
      ['b', [true]],
    ]);
  });

  it(`keeps only the last failing trial's category and transcript ${TestTypes.UNIT}`, () => {
    const report = buildReport({
      ...meta,
      status: 'complete',
      expected: new Map([['a', 3]]),
      trials: [
        trial('a', 1, false, { failureCategory: 'prose_question', transcript: 'first' }),
        trial('a', 2, true),
        trial('a', 3, false, { failureCategory: 'model-error', transcript: 'last' }),
      ],
    });
    expect(report.results[0]).to.deep.include({
      failureCategory: 'model-error',
      transcript: 'last',
    });
  });

  it(`omits category and transcript when every trial passed ${TestTypes.UNIT}`, () => {
    const report = buildReport({
      ...meta,
      status: 'complete',
      expected: new Map([['a', 1]]),
      trials: [trial('a', 1, true, { transcript: 'ignored' })],
    });
    expect(report.results[0]).to.deep.equal({ evalId: 'a', trials: [true] });
  });

  it(`leaves out evals that did not finish all their trials, as a cancelled run would ${TestTypes.UNIT}`, () => {
    const report = buildReport({
      ...meta,
      status: 'cancelled',
      expected: new Map([
        ['a', 2],
        ['b', 2],
      ]),
      trials: [trial('a', 1, true), trial('a', 2, true), trial('b', 1, false)],
    });
    expect(report.results.map((r) => r.evalId)).to.deep.equal(['a']);
    expect(report.status).to.equal('cancelled');
  });

  it(`records each eval's content hash so the page can tell it changed later ${TestTypes.UNIT}`, () => {
    const report = buildReport({
      ...meta,
      status: 'complete',
      expected: new Map([['a', 1]]),
      evalHashes: new Map([['a', 'abc123']]),
      trials: [trial('a', 1, true)],
    });
    expect(report.results[0]?.evalHash).to.equal('abc123');
  });

  it(`records run metadata and that no judge was used ${TestTypes.UNIT}`, () => {
    const report = buildReport({
      ...meta,
      status: 'complete',
      sampling: { temperature: 0, seed: 42 },
      harness: { sha: 'abc' },
      expected: new Map(),
      trials: [],
    });
    expect(report).to.deep.include({
      runId: 'run-1',
      provider: 'ollama',
      model: 'gpt-oss:20b',
      judge: 'none',
      sampling: { temperature: 0, seed: 42 },
      harness: { sha: 'abc' },
      dataHash: 'h',
    });
  });
});

describe('computeDataHash', () => {
  it(`is stable for the same evals and capabilities, whatever the order ${TestTypes.UNIT}`, () => {
    const a = makeEval({ id: 'a' });
    const b = makeEval({ id: 'b' });
    const caps = [makeCapability()];
    expect(computeDataHash([a, b], caps)).to.equal(computeDataHash([b, a], caps));
  });

  it(`changes when an eval changes ${TestTypes.UNIT}`, () => {
    const caps = [makeCapability()];
    expect(computeDataHash([makeEval()], caps)).to.not.equal(
      computeDataHash([makeEval({ name: 'Different' })], caps),
    );
  });

  it(`changes when a capability changes ${TestTypes.UNIT}`, () => {
    const evals = [makeEval()];
    expect(computeDataHash(evals, [makeCapability()])).to.not.equal(
      computeDataHash(evals, [makeCapability({ trials: 9 })]),
    );
  });
});
