import { expect } from 'chai';
import { parse } from 'yaml';
import { evalToYaml, capabilitiesToYaml, reportToYaml } from './serialize.js';
import { parseCapabilities, parseEval, parseReport, type Report } from './schemas.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

describe('evalToYaml', () => {
  it(`round-trips back to an equal eval ${TestTypes.UNIT}`, () => {
    const original = makeEval({
      input: [
        { kind: 'user', text: 'Save a note.' },
        { kind: 'tool', tool: 'wiki_locate', args: { q: 'groceries' }, result: { hits: [] } },
        { kind: 'user', text: 'Now create it.' },
      ],
      expect: {
        type: 'tool-call',
        tool: 'wiki_create_page',
        shouldCall: true,
        argChecks: [{ path: 'wiki', match: 'equals', value: 'user' }],
      },
    });
    const parsed = parseEval(parse(evalToYaml(original)));
    expect(parsed.ok && parsed.value).to.deep.equal(original);
  });

  it(`writes keys in a fixed order so diffs stay small ${TestTypes.UNIT}`, () => {
    const keys = Object.keys(parse(evalToYaml(makeEval())));
    expect(keys).to.deep.equal([
      'id',
      'name',
      'purpose',
      'capability',
      'origin',
      'input',
      'expect',
    ]);
  });

  it(`omits capability entirely when the eval is unassigned ${TestTypes.UNIT}`, () => {
    const unassigned = makeUnassignedEval();
    expect(evalToYaml(unassigned)).to.not.contain('capability');
  });

  it(`does not fold long purpose text across lines ${TestTypes.UNIT}`, () => {
    const purpose = 'word '.repeat(60).trim();
    const text = evalToYaml(makeEval({ purpose }));
    expect(text).to.contain(`purpose: ${purpose}`);
  });

  it(`never writes null for absent optional values ${TestTypes.UNIT}`, () => {
    expect(evalToYaml(makeEval())).to.not.contain('null');
  });
});

describe('capabilitiesToYaml', () => {
  it(`round-trips a list of capabilities ${TestTypes.UNIT}`, () => {
    const caps = [
      makeCapability(),
      makeCapability({ id: 'b', name: 'B', dependsOn: ['tool-args-nested'] }),
    ];
    const parsed = parseCapabilities(parse(capabilitiesToYaml(caps)));
    expect(parsed.ok && parsed.value.capabilities).to.deep.equal(caps);
  });

  it(`serializes an empty list as an empty capabilities array ${TestTypes.UNIT}`, () => {
    expect(parse(capabilitiesToYaml([]))).to.deep.equal({ capabilities: [] });
  });
});

describe('reportToYaml', () => {
  const report: Report = {
    runId: 'run-1',
    model: 'gpt-oss:20b',
    provider: 'ollama',
    startedAt: '2026-12-20T10:00:00.000Z',
    finishedAt: '2026-12-20T10:05:00.000Z',
    status: 'cancelled',
    sampling: { temperature: 0, seed: 42 },
    harness: { sha: 'abc123' },
    dataHash: 'hash',
    judge: 'none',
    results: [
      {
        evalId: 'a',
        trials: [true, false],
        evalHash: 'h1',
        failureCategory: 'model-error',
        transcript: 'oops',
      },
      { evalId: 'b', trials: [true, true] },
    ],
  };

  it(`round-trips every field through the schema ${TestTypes.UNIT}`, () => {
    const parsed = parseReport(parse(reportToYaml(report)));
    expect(parsed.ok && parsed.value).to.deep.equal(report);
  });

  it(`writes keys in a fixed order so diffs stay small ${TestTypes.UNIT}`, () => {
    const keys = Object.keys(parse(reportToYaml(report)));
    expect(keys).to.deep.equal([
      'runId',
      'model',
      'provider',
      'startedAt',
      'finishedAt',
      'status',
      'sampling',
      'harness',
      'dataHash',
      'judge',
      'results',
    ]);
  });

  it(`omits optional fields that are absent instead of writing null ${TestTypes.UNIT}`, () => {
    const text = reportToYaml({ runId: 'r', model: 'm', startedAt: 's', results: [] });
    expect(text).to.not.contain('null');
    expect(Object.keys(parse(text))).to.deep.equal(['runId', 'model', 'startedAt', 'results']);
  });

  it(`still parses a report written before the new fields existed ${TestTypes.UNIT}`, () => {
    const old = 'runId: x\nmodel: m\nstartedAt: s\nresults:\n  - evalId: a\n    trials: [true]\n';
    expect(parseReport(parse(old)).ok).to.equal(true);
  });
});
