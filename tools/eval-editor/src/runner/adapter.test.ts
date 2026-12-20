import { expect } from 'chai';
import {
  describeNothingToRun,
  buildSuite,
  parseCheckValue,
  toScenarios,
  trialsFor,
  UNASSIGNED_TRIALS,
} from './adapter.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';
import type { Eval } from '../domain/schemas.js';

const ok = (ev: Eval, trials = 1) => {
  const result = toScenarios(ev, trials);
  if (!result.ok) throw new Error(result.message);
  return result.scenarios;
};

describe('toScenarios', () => {
  it(`maps one user turn that should call a tool to a tool-call scenario ${TestTypes.UNIT}`, () => {
    const [s] = ok(makeEval());
    expect(s).to.deep.include({
      id: 'nested-args-wiki-create#1',
      type: 'tool-call',
      input: 'Save a note called groceries to the user wiki.',
      tool: 'wiki_create_page',
    });
  });

  it(`carries the eval's name and purpose onto each scenario ${TestTypes.UNIT}`, () => {
    const [s] = ok(makeEval());
    expect(s?.name).to.equal(makeEval().name);
    expect(s?.purpose).to.equal(makeEval().purpose);
  });

  it(`expands one scenario per trial with numbered ids ${TestTypes.UNIT}`, () => {
    const ids = ok(makeEval(), 3).map((s) => s.id);
    expect(ids).to.deep.equal([
      'nested-args-wiki-create#1',
      'nested-args-wiki-create#2',
      'nested-args-wiki-create#3',
    ]);
  });

  it(`maps seeded tool turns to a tool-sequence scenario with turns in order ${TestTypes.UNIT}`, () => {
    const ev = makeEval({
      input: [
        { kind: 'user', text: 'List my wikis.' },
        { kind: 'tool', tool: 'wiki_list', args: {}, result: ['work'] },
        { kind: 'user', text: 'Save a note in the first one.' },
      ],
    });
    const [s] = ok(ev);
    expect(s).to.deep.include({ type: 'tool-sequence', tool: 'wiki_create_page' });
    expect(s && 'turns' in s && s.turns).to.deep.equal([
      { user: 'List my wikis.' },
      { tool: 'wiki_list', args: {}, result: ['work'] },
      { user: 'Save a note in the first one.' },
    ]);
  });

  it(`maps a single-turn should-not-call eval to a negated tool-sequence ${TestTypes.UNIT}`, () => {
    const ev = makeEval({
      expect: { type: 'tool-call', tool: 'schedule_wakeup', shouldCall: false, argChecks: [] },
    });
    const [s] = ok(ev);
    expect(s).to.deep.include({ type: 'tool-sequence', tool: '!schedule_wakeup' });
    expect(s && 'turns' in s && s.turns).to.deep.equal([
      { user: 'Save a note called groceries to the user wiki.' },
    ]);
  });

  it(`drops arg checks from a should-not-call eval, as the runner ignores them ${TestTypes.UNIT}`, () => {
    const ev = makeEval({
      expect: {
        type: 'tool-call',
        tool: 'x',
        shouldCall: false,
        argChecks: [{ path: 'a', match: 'exists' }],
      },
    });
    const [s] = ok(ev);
    expect(s && 'argChecks' in s).to.equal(false);
  });

  it(`maps arg checks one to one with typed values ${TestTypes.UNIT}`, () => {
    const ev = makeEval({
      expect: {
        type: 'tool-call',
        tool: 'wiki_create_page',
        shouldCall: true,
        argChecks: [
          { path: 'wiki', match: 'equals', value: 'work' },
          { path: 'corpus.raw', match: 'exists' },
          { path: 'title', match: 'contains', value: 'standup' },
          { path: 'count', match: 'equals', value: '3' },
        ],
      },
    });
    const [s] = ok(ev);
    expect(s && 'argChecks' in s && s.argChecks).to.deep.equal([
      { path: 'wiki', match: 'equals', value: 'work' },
      { path: 'corpus.raw', match: 'exists' },
      { path: 'title', match: 'contains', value: 'standup' },
      { path: 'count', match: 'equals', value: 3 },
    ]);
  });

  it(`requires every arg check to pass by setting minScore to 1 ${TestTypes.UNIT}`, () => {
    expect(ok(makeEval())[0]?.minScore).to.equal(1);
  });

  it(`refuses an eval whose conversation does not start with a user turn ${TestTypes.UNIT}`, () => {
    const ev = makeEval({ input: [{ kind: 'tool', tool: 't', args: {}, result: null }] });
    const result = toScenarios(ev, 1);
    expect(result.ok).to.equal(false);
  });

  it(`refuses zero trials ${TestTypes.UNIT}`, () => {
    expect(toScenarios(makeEval(), 0).ok).to.equal(false);
  });
});

describe('parseCheckValue', () => {
  it(`leaves exists without a value ${TestTypes.UNIT}`, () => {
    expect(parseCheckValue('exists', 'ignored')).to.equal(undefined);
  });
  it(`reads equals as a number, boolean or null when the text is such JSON ${TestTypes.UNIT}`, () => {
    expect([
      parseCheckValue('equals', '3'),
      parseCheckValue('equals', 'true'),
      parseCheckValue('equals', 'null'),
    ]).to.deep.equal([3, true, null]);
  });
  it(`keeps equals as text otherwise, including quoted JSON text ${TestTypes.UNIT}`, () => {
    expect([parseCheckValue('equals', 'work'), parseCheckValue('equals', '"5"')]).to.deep.equal([
      'work',
      '5',
    ]);
  });
  it(`keeps contains as raw text even when it looks like a number ${TestTypes.UNIT}`, () => {
    expect(parseCheckValue('contains', '3')).to.equal('3');
  });
  it(`reads oneOf from a JSON array ${TestTypes.UNIT}`, () => {
    expect(parseCheckValue('oneOf', '["a","b"]')).to.deep.equal(['a', 'b']);
  });
  it(`reads oneOf from comma-separated text, trimming each item ${TestTypes.UNIT}`, () => {
    expect(parseCheckValue('oneOf', 'a, b ,3')).to.deep.equal(['a', 'b', 3]);
  });
});

describe('trialsFor', () => {
  it(`uses the capability's trial count ${TestTypes.UNIT}`, () => {
    expect(trialsFor(makeEval(), [makeCapability({ trials: 5 })])).to.equal(5);
  });
  it(`falls back to ${UNASSIGNED_TRIALS} for an unassigned eval ${TestTypes.UNIT}`, () => {
    expect(trialsFor(makeUnassignedEval(), [makeCapability()])).to.equal(UNASSIGNED_TRIALS);
  });
  it(`falls back when the capability no longer exists ${TestTypes.UNIT}`, () => {
    expect(trialsFor(makeEval({ capability: 'gone' }), [makeCapability()])).to.equal(
      UNASSIGNED_TRIALS,
    );
  });
});

describe('buildSuite', () => {
  it(`wraps scenarios in a suite that applies the harness system prompt ${TestTypes.UNIT}`, () => {
    const suite = buildSuite(ok(makeEval()));
    expect(suite.suite).to.deep.include({ id: 'eval-editor', appliesHarnessSystemPrompt: true });
    expect(suite.scenarios).to.have.length(1);
  });
});

describe('describeNothingToRun', () => {
  const base = { dataDir: 'data', loadable: 0, invalid: [] as string[] };

  it(`points at the eval editor when the folder has no evals ${TestTypes.UNIT}`, () => {
    expect(describeNothingToRun(base)).to.contain('No evals found in data/evals');
  });

  it(`names the files that failed to load instead of saying there are none ${TestTypes.UNIT}`, () => {
    const message = describeNothingToRun({ ...base, invalid: ['a', 'b'] });
    expect(message).to.contain('2 eval file(s)');
    expect(message).to.contain('a, b');
  });

  it(`says the capability is empty when other evals exist ${TestTypes.UNIT}`, () => {
    expect(describeNothingToRun({ ...base, loadable: 3, capability: 'c' })).to.equal(
      'Capability "c" has no evals.',
    );
  });

  it(`does not blame the capability when nothing loaded at all ${TestTypes.UNIT}`, () => {
    expect(describeNothingToRun({ ...base, capability: 'c' })).to.contain('No evals found');
  });
});
