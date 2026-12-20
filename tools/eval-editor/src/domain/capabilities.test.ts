import { expect } from 'chai';
import {
  blockedDependencies,
  canDelete,
  capabilityHealth,
  coverage,
  renameCapability,
  suggestCapability,
  wouldCreateCycle,
} from './capabilities.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const cap = (id: string, dependsOn: string[] = []) => makeCapability({ id, name: id, dependsOn });

describe('wouldCreateCycle', () => {
  it(`rejects a capability depending on itself ${TestTypes.UNIT}`, () => {
    expect(wouldCreateCycle([cap('a')], 'a', ['a'])).to.equal(true);
  });

  it(`rejects a two-node cycle ${TestTypes.UNIT}`, () => {
    expect(wouldCreateCycle([cap('a'), cap('b', ['a'])], 'a', ['b'])).to.equal(true);
  });

  it(`rejects a three-node cycle ${TestTypes.UNIT}`, () => {
    const caps = [cap('a'), cap('b', ['a']), cap('c', ['b'])];
    expect(wouldCreateCycle(caps, 'a', ['c'])).to.equal(true);
  });

  it(`allows a diamond, which shares a dependency without looping ${TestTypes.UNIT}`, () => {
    const caps = [cap('base'), cap('left', ['base']), cap('right', ['base']), cap('top')];
    expect(wouldCreateCycle(caps, 'top', ['left', 'right'])).to.equal(false);
  });

  it(`ignores unknown dependency ids ${TestTypes.UNIT}`, () => {
    expect(wouldCreateCycle([cap('a')], 'a', ['ghost'])).to.equal(false);
  });
});

describe('blockedDependencies', () => {
  it(`blocks the capability itself and everything that already depends on it ${TestTypes.UNIT}`, () => {
    const caps = [cap('a'), cap('b', ['a']), cap('c', ['b']), cap('d')];
    expect([...blockedDependencies(caps, 'a')].sort()).to.deep.equal(['a', 'b', 'c']);
  });
});

describe('renameCapability', () => {
  const state = () => ({
    capabilities: [cap('old'), cap('dependent', ['old']), cap('other')],
    evals: [
      makeEval({ id: 'e1', capability: 'old' }),
      makeEval({ id: 'e2', capability: 'other' }),
      makeUnassignedEval({ id: 'e3' }),
    ],
  });

  it(`moves the id and rewrites the evals and dependencies that reference it ${TestTypes.UNIT}`, () => {
    const result = renameCapability(state(), 'old', 'new');
    expect(result.ok).to.equal(true);
    if (!result.ok) return;
    expect(result.capabilities.map((c) => c.id)).to.deep.equal(['new', 'dependent', 'other']);
    expect(result.capabilities[1]?.dependsOn).to.deep.equal(['new']);
    expect(result.evals.find((e) => e.id === 'e1')?.capability).to.equal('new');
  });

  it(`reports which evals changed so only those files are rewritten ${TestTypes.UNIT}`, () => {
    const result = renameCapability(state(), 'old', 'new');
    expect(result.ok && result.changedEvalIds).to.deep.equal(['e1']);
  });

  it(`leaves unrelated evals untouched ${TestTypes.UNIT}`, () => {
    const result = renameCapability(state(), 'old', 'new');
    expect(result.ok && result.evals.find((e) => e.id === 'e2')?.capability).to.equal('other');
  });

  it(`rejects a new id that already exists ${TestTypes.UNIT}`, () => {
    expect(renameCapability(state(), 'old', 'other').ok).to.equal(false);
  });

  it(`rejects an invalid new id ${TestTypes.UNIT}`, () => {
    expect(renameCapability(state(), 'old', 'Bad Id').ok).to.equal(false);
  });

  it(`rejects renaming a capability that does not exist ${TestTypes.UNIT}`, () => {
    expect(renameCapability(state(), 'ghost', 'new').ok).to.equal(false);
  });

  it(`treats renaming to the same id as a no-op ${TestTypes.UNIT}`, () => {
    const result = renameCapability(state(), 'old', 'old');
    expect(result.ok && result.changedEvalIds).to.deep.equal([]);
  });
});

describe('canDelete', () => {
  it(`is blocked while evals are assigned, naming them ${TestTypes.UNIT}`, () => {
    const result = canDelete(
      { capabilities: [cap('a')], evals: [makeEval({ id: 'e1', capability: 'a' })] },
      'a',
    );
    expect(result).to.deep.include({ ok: false, evalIds: ['e1'] });
  });

  it(`is blocked while another capability depends on it ${TestTypes.UNIT}`, () => {
    const result = canDelete({ capabilities: [cap('a'), cap('b', ['a'])], evals: [] }, 'a');
    expect(result).to.deep.include({ ok: false, dependents: ['b'] });
  });

  it(`is allowed when nothing references it ${TestTypes.UNIT}`, () => {
    expect(canDelete({ capabilities: [cap('a')], evals: [] }, 'a').ok).to.equal(true);
  });
});

describe('coverage', () => {
  it(`counts should-call and should-not-call per capability and the unassigned total ${TestTypes.UNIT}`, () => {
    const evals = [
      makeEval({ id: 'e1', capability: 'a' }),
      makeEval({
        id: 'e2',
        capability: 'a',
        expect: { type: 'tool-call', tool: 't', shouldCall: false, argChecks: [] },
      }),
      makeUnassignedEval({ id: 'e3' }),
    ];
    const result = coverage([cap('a'), cap('b')], evals);
    expect(result.byCapability['a']).to.deep.equal({ total: 2, shouldCall: 1, shouldNotCall: 1 });
    expect(result.byCapability['b']).to.deep.equal({ total: 0, shouldCall: 0, shouldNotCall: 0 });
    expect(result.unassigned).to.equal(1);
  });

  it(`counts an eval pointing at a missing capability as unassigned ${TestTypes.UNIT}`, () => {
    const result = coverage([cap('a')], [makeEval({ id: 'e1', capability: 'ghost' })]);
    expect(result.unassigned).to.equal(1);
  });
});

describe('capabilityHealth', () => {
  const neg = (id: string) =>
    makeEval({ id, expect: { type: 'tool-call', tool: 't', shouldCall: false, argChecks: [] } });
  const levels = (
    c: ReturnType<typeof makeCapability>,
    evals: ReturnType<typeof makeEval>[],
    v?: Record<string, 'valid' | 'stale' | 'not-validated'>,
  ) => capabilityHealth(c, evals, v);

  it(`is good when counts, balance and meaning are all satisfied ${TestTypes.UNIT}`, () => {
    const evals = [makeEval({ id: 'a' }), makeEval({ id: 'b' }), neg('c')];
    expect(levels(makeCapability(), evals).status).to.equal('good');
  });

  it(`is critical for a Required capability with too few evals ${TestTypes.UNIT}`, () => {
    const health = levels(makeCapability(), [makeEval({ id: 'a' }), neg('c')]);
    expect(health.status).to.equal('crit');
  });

  it(`is only a warning for a Recommended capability with too few evals ${TestTypes.UNIT}`, () => {
    const health = levels(makeCapability({ required: false, threshold: 60 }), [
      makeEval({ id: 'a' }),
      neg('c'),
    ]);
    expect(health.status).to.equal('warn');
  });

  it(`flags a capability with no should-not-call eval as critical ${TestTypes.UNIT}`, () => {
    const evals = [makeEval({ id: 'a' }), makeEval({ id: 'b' }), makeEval({ id: 'c' })];
    const health = levels(makeCapability(), evals);
    expect(
      health.checks.some((c) => c.level === 'crit' && /should-not-call/.test(c.message)),
    ).to.equal(true);
  });

  it(`skips the should-not-call check when the minimum is zero ${TestTypes.UNIT}`, () => {
    const evals = [makeEval({ id: 'a' }), makeEval({ id: 'b' }), makeEval({ id: 'c' })];
    const health = levels(makeCapability({ minShouldNotCall: 0 }), evals);
    expect(health.checks.some((c) => /should-not-call/.test(c.message))).to.equal(false);
  });

  it(`warns about evals that are not validated when statuses are supplied ${TestTypes.UNIT}`, () => {
    const evals = [makeEval({ id: 'a' }), makeEval({ id: 'b' }), neg('c')];
    const health = levels(makeCapability(), evals, { a: 'valid', b: 'not-validated', c: 'stale' });
    expect(
      health.checks.some((c) => c.level === 'warn' && /2 .*not validated/i.test(c.message)),
    ).to.equal(true);
  });

  it(`says nothing about validation when no statuses are supplied ${TestTypes.UNIT}`, () => {
    const evals = [makeEval({ id: 'a' }), makeEval({ id: 'b' }), neg('c')];
    expect(levels(makeCapability(), evals).checks.some((c) => /validat/i.test(c.message))).to.equal(
      false,
    );
  });

  it(`warns when the user-facing meaning is empty ${TestTypes.UNIT}`, () => {
    const evals = [makeEval({ id: 'a' }), makeEval({ id: 'b' }), neg('c')];
    expect(levels(makeCapability({ meaning: '' }), evals).status).to.equal('warn');
  });

  it(`warns when a Required capability accepts less than 100% ${TestTypes.UNIT}`, () => {
    const evals = [makeEval({ id: 'a' }), makeEval({ id: 'b' }), neg('c')];
    expect(levels(makeCapability({ threshold: 80 }), evals).status).to.equal('warn');
  });
});

describe('suggestCapability', () => {
  const caps = [cap('nested'), cap('choice')];

  it(`suggests the capability whose evals use the same tool most often ${TestTypes.UNIT}`, () => {
    const evals = [
      makeEval({
        id: 'e1',
        capability: 'nested',
        expect: { type: 'tool-call', tool: 'wiki_create_page', shouldCall: true, argChecks: [] },
      }),
      makeEval({
        id: 'e2',
        capability: 'nested',
        expect: { type: 'tool-call', tool: 'wiki_create_page', shouldCall: true, argChecks: [] },
      }),
      makeEval({
        id: 'e3',
        capability: 'choice',
        expect: { type: 'tool-call', tool: 'wiki_create_page', shouldCall: true, argChecks: [] },
      }),
    ];
    const target = makeUnassignedEval({
      id: 'new',
      expect: { type: 'tool-call', tool: 'wiki_create_page', shouldCall: true, argChecks: [] },
    });
    expect(suggestCapability(target, caps, evals)).to.equal('nested');
  });

  it(`returns null when no assigned eval uses that tool ${TestTypes.UNIT}`, () => {
    const target = makeUnassignedEval({
      id: 'new',
      expect: { type: 'tool-call', tool: 'unseen_tool', shouldCall: true, argChecks: [] },
    });
    expect(
      suggestCapability(target, caps, [makeEval({ id: 'e1', capability: 'nested' })]),
    ).to.equal(null);
  });

  it(`never suggests a capability that no longer exists ${TestTypes.UNIT}`, () => {
    const evals = [makeEval({ id: 'e1', capability: 'ghost' })];
    expect(suggestCapability(makeUnassignedEval({ id: 'new' }), caps, evals)).to.equal(null);
  });
});
