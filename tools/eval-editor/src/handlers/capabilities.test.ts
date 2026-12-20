import { expect } from 'chai';
import {
  acceptSuggestions,
  assignEvals,
  assignPicker,
  capabilityEditor,
  deleteCapability,
  listCapabilities,
  saveCapability,
  unassignEval,
  unassignedInbox,
} from './capabilities.js';
import { capabilityToDraft } from '../domain/draft.js';
import { seedStore } from '../test-support/seed.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';
import type { Capability } from '../domain/schemas.js';

const entriesFor = (c: Capability, over: Record<string, string> = {}): [string, string][] => {
  const d = capabilityToDraft(c);
  const base: [string, string][] = [
    ['id', d.id],
    ['name', d.name],
    ['required', String(d.required)],
    ['description', d.description],
    ['meaning', d.meaning],
    ['trials', d.trials],
    ['threshold', d.threshold],
    ['minScenarios', d.minScenarios],
    ['minShouldNotCall', d.minShouldNotCall],
    ...d.dependsOn.map((dep): [string, string] => ['dependsOn', dep]),
  ];
  return base.map(([k, v]) => [k, over[k] ?? v]);
};

describe('listCapabilities', () => {
  it(`groups capabilities into Required and Recommended with their eval counts ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({
      capabilities: [
        makeCapability({ id: 'req' }),
        makeCapability({ id: 'rec', required: false, threshold: 60 }),
      ],
      evals: [
        makeEval({ id: 'e1', capability: 'req' }),
        makeEval({ id: 'e2', capability: 'rec' }),
        makeUnassignedEval({ id: 'e3' }),
      ],
    });
    const view = await listCapabilities(store);
    expect(view.required.map((r) => r.capability.id)).to.deep.equal(['req']);
    expect(view.recommended.map((r) => r.capability.id)).to.deep.equal(['rec']);
    expect(view.required[0]?.coverage.total).to.equal(1);
    expect(view.unassigned).to.equal(1);
  });

  it(`counts evals that fail to load so the page can point at them ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({
      capabilities: [],
      files: { '/data/evals/broken.yaml': 'id: [' },
    });
    expect((await listCapabilities(store)).invalidEvals).to.equal(1);
  });
});

describe('capabilityEditor', () => {
  it(`reports a capability that does not exist as missing ${TestTypes.UNIT}`, async () => {
    expect((await capabilityEditor(await seedStore(), 'nope')).state).to.equal('missing');
  });

  it(`offers sensible defaults for a new capability ${TestTypes.UNIT}`, async () => {
    const view = await capabilityEditor(await seedStore(), null);
    expect(view.state === 'ok' && view.draft).to.deep.include({
      required: true,
      trials: '3',
      threshold: '100',
    });
  });

  it(`disables dependency choices that would create a cycle ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({
      capabilities: [
        makeCapability({ id: 'a' }),
        makeCapability({ id: 'b', dependsOn: ['a'] }),
        makeCapability({ id: 'c' }),
      ],
    });
    const view = await capabilityEditor(store, 'a');
    if (view.state !== 'ok') throw new Error('expected ok');
    expect(Object.fromEntries(view.dependencyOptions.map((o) => [o.id, o.disabled]))).to.deep.equal(
      { b: true, c: false },
    );
  });

  it(`lists the evals assigned to it ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({
      capabilities: [makeCapability({ id: 'a' })],
      evals: [makeEval({ id: 'e1', capability: 'a' }), makeUnassignedEval({ id: 'e2' })],
    });
    const view = await capabilityEditor(store, 'a');
    expect(view.state === 'ok' && view.assigned.map((e) => e.id)).to.deep.equal(['e1']);
  });
});

describe('saveCapability', () => {
  it(`creates a new capability ${TestTypes.UNIT}`, async () => {
    const store = await seedStore();
    const result = await saveCapability(store, null, entriesFor(makeCapability({ id: 'fresh' })));
    expect(result.ok).to.equal(true);
    expect((await store.loadCapabilities()).map((c) => c.id)).to.deep.equal(['fresh']);
  });

  it(`refuses a duplicate id and keeps what was typed ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({ capabilities: [makeCapability({ id: 'a' })] });
    const result = await saveCapability(
      store,
      null,
      entriesFor(makeCapability({ id: 'a', name: 'Typed name' })),
    );
    expect(result.ok).to.equal(false);
    if (result.ok || result.view.state !== 'ok') throw new Error('expected a re-rendered form');
    expect(result.view.errors['id']).to.contain('already exists');
    expect(result.view.draft.name).to.equal('Typed name');
  });

  it(`shows validation errors next to the field ${TestTypes.UNIT}`, async () => {
    const store = await seedStore();
    const result = await saveCapability(
      store,
      null,
      entriesFor(makeCapability(), { trials: 'many', name: '' }),
    );
    if (result.ok || result.view.state !== 'ok') throw new Error('expected a re-rendered form');
    expect(Object.keys(result.view.errors)).to.include.members(['trials', 'name']);
  });

  it(`updates the fields of an existing capability ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({ capabilities: [makeCapability({ id: 'a' })] });
    await saveCapability(
      store,
      'a',
      entriesFor(makeCapability({ id: 'a' }), { name: 'Renamed display name' }),
    );
    expect((await store.loadCapabilities())[0]?.name).to.equal('Renamed display name');
  });

  it(`rename carries its evals and dependents along and reports how many evals moved ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({
      capabilities: [
        makeCapability({ id: 'old' }),
        makeCapability({ id: 'dep', dependsOn: ['old'] }),
      ],
      evals: [makeEval({ id: 'e1', capability: 'old' }), makeEval({ id: 'e2', capability: 'old' })],
    });
    const result = await saveCapability(
      store,
      'old',
      entriesFor(makeCapability({ id: 'old' }), { id: 'new' }),
    );
    expect(result.ok && result.renamedEvals).to.equal(2);
    expect((await store.loadCapabilities()).map((c) => [c.id, c.dependsOn.join()])).to.deep.equal([
      ['new', ''],
      ['dep', 'new'],
    ]);
    const e1 = await store.readEval('e1');
    expect(e1.state === 'ok' && e1.eval.capability).to.equal('new');
  });

  it(`refuses a rename onto an existing id ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({
      capabilities: [makeCapability({ id: 'a' }), makeCapability({ id: 'b' })],
    });
    const result = await saveCapability(
      store,
      'a',
      entriesFor(makeCapability({ id: 'a' }), { id: 'b' }),
    );
    expect(result.ok).to.equal(false);
  });

  it(`refuses a dependency that would create a cycle ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({
      capabilities: [makeCapability({ id: 'a' }), makeCapability({ id: 'b', dependsOn: ['a'] })],
    });
    const result = await saveCapability(store, 'a', [
      ...entriesFor(makeCapability({ id: 'a' })),
      ['dependsOn', 'b'],
    ]);
    if (result.ok || result.view.state !== 'ok') throw new Error('expected a re-rendered form');
    expect(result.view.errors['dependsOn']).to.contain('cycle');
  });

  it(`refuses a dependency on a capability that does not exist ${TestTypes.UNIT}`, async () => {
    const store = await seedStore();
    const result = await saveCapability(store, null, [
      ...entriesFor(makeCapability({ id: 'a' })),
      ['dependsOn', 'ghost'],
    ]);
    expect(result.ok).to.equal(false);
  });
});

describe('deleteCapability', () => {
  it(`is refused while evals are assigned, naming them ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({
      capabilities: [makeCapability({ id: 'a' })],
      evals: [makeEval({ id: 'e1', capability: 'a' })],
    });
    const result = await deleteCapability(store, 'a');
    expect(result.ok === false && result.message).to.contain('e1');
    expect(await store.loadCapabilities()).to.have.length(1);
  });

  it(`deletes an unreferenced capability ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({ capabilities: [makeCapability({ id: 'a' })] });
    expect((await deleteCapability(store, 'a')).ok).to.equal(true);
    expect(await store.loadCapabilities()).to.deep.equal([]);
  });
});

describe('assigning evals', () => {
  const seed = () =>
    seedStore({
      capabilities: [makeCapability({ id: 'a' }), makeCapability({ id: 'b' })],
      evals: [
        makeEval({ id: 'e1', capability: 'a' }),
        makeUnassignedEval({ id: 'e2', name: 'Searchable thing' }),
        makeEval({ id: 'e3', capability: 'b' }),
      ],
    });

  it(`marks each picker row with where the eval lives now ${TestTypes.UNIT}`, async () => {
    const view = await assignPicker(await seed(), 'a', '');
    expect(view?.rows.map((r) => [r.eval.id, r.current?.id ?? null, r.alreadyHere])).to.deep.equal([
      ['e1', 'a', true],
      ['e2', null, false],
      ['e3', 'b', false],
    ]);
  });

  it(`filters the picker by text on id, name or tool ${TestTypes.UNIT}`, async () => {
    expect(
      (await assignPicker(await seed(), 'a', 'searchable'))?.rows.map((r) => r.eval.id),
    ).to.deep.equal(['e2']);
  });

  it(`moves chosen evals into the capability, including ones in another capability ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    expect(await assignEvals(store, 'a', ['e2', 'e3'])).to.equal(2);
    const e3 = await store.readEval('e3');
    expect(e3.state === 'ok' && e3.eval.capability).to.equal('a');
  });

  it(`does nothing for a capability that does not exist ${TestTypes.UNIT}`, async () => {
    expect(await assignEvals(await seed(), 'ghost', ['e2'])).to.equal(0);
  });

  it(`unassigns an eval without touching others ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    await unassignEval(store, 'a', 'e1');
    const e1 = await store.readEval('e1');
    expect(e1.state === 'ok' && 'capability' in e1.eval).to.equal(false);
  });
});

describe('unassigned inbox', () => {
  const seed = () =>
    seedStore({
      capabilities: [makeCapability({ id: 'a' })],
      evals: [
        makeEval({ id: 'known', capability: 'a' }),
        makeUnassignedEval({ id: 'same-tool' }),
        makeUnassignedEval({
          id: 'other-tool',
          expect: { type: 'tool-call', tool: 'unseen', shouldCall: true, argChecks: [] },
        }),
      ],
    });

  it(`lists unassigned evals with a suggestion where the tool matches ${TestTypes.UNIT}`, async () => {
    const rows = await unassignedInbox(await seed());
    expect(rows.map((r) => [r.eval.id, r.suggestion?.id ?? null])).to.deep.equal([
      ['other-tool', null],
      ['same-tool', 'a'],
    ]);
  });

  it(`accepts every suggestion at once and leaves unmatched evals alone ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    expect(await acceptSuggestions(store, 'all')).to.equal(1);
    const assigned = await store.readEval('same-tool');
    expect(assigned.state === 'ok' && assigned.eval.capability).to.equal('a');
    const untouched = await store.readEval('other-tool');
    expect(untouched.state === 'ok' && 'capability' in untouched.eval).to.equal(false);
  });

  it(`accepts only the evals that were chosen ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    expect(await acceptSuggestions(store, ['other-tool'])).to.equal(0);
  });
});
