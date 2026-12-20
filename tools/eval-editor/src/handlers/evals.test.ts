import { expect } from 'chai';
import { deleteEvalById, emptyFilters, evalEditor, listEvals, saveEval } from './evals.js';
import { emptyEvalDraft, evalToDraft, type EvalDraft } from '../domain/draft.js';
import { contentHash } from '../domain/hash.js';
import { seedStore } from '../test-support/seed.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const neg = (id: string, capability?: string) =>
  makeEval({
    id,
    ...(capability ? { capability } : {}),
    expect: { type: 'tool-call', tool: 'other_tool', shouldCall: false, argChecks: [] },
  });

function entriesOf(draft: EvalDraft): [string, string][] {
  const e: [string, string][] = [
    ['id', draft.id],
    ['name', draft.name],
    ['purpose', draft.purpose],
    ['capability', draft.capability],
    ['originKind', draft.originKind],
    ['originRef', draft.originRef],
    ['tool', draft.tool],
  ];
  if (draft.shouldNotCall) e.push(['shouldNotCall', 'on']);
  draft.turns.forEach((t, i) => {
    e.push(
      [`turn.${i}.kind`, t.kind],
      [`turn.${i}.text`, t.text],
      [`turn.${i}.tool`, t.tool],
      [`turn.${i}.args`, t.args],
      [`turn.${i}.result`, t.result],
    );
  });
  draft.argChecks.forEach((c, i) =>
    e.push(
      [`check.${i}.path`, c.path],
      [`check.${i}.match`, c.match],
      [`check.${i}.value`, c.value],
    ),
  );
  return e;
}

const seed = () =>
  seedStore({
    capabilities: [
      makeCapability({ id: 'req' }),
      makeCapability({ id: 'rec', required: false, threshold: 60 }),
    ],
    evals: [
      makeEval({ id: 'a-call', capability: 'req', origin: { kind: 'thread-export', ref: 't1' } }),
      neg('b-nocall', 'req'),
      makeEval({ id: 'c-rec', capability: 'rec' }),
      makeUnassignedEval({ id: 'd-free', name: 'Loose eval' }),
    ],
  });

const ids = async (patch: Partial<ReturnType<typeof emptyFilters>>) =>
  (await listEvals(await seed(), { ...emptyFilters(), ...patch })).rows.map((r) => r.eval.id);

describe('listEvals filters', () => {
  it(`shows everything with no filters ${TestTypes.UNIT}`, async () => {
    expect(await ids({})).to.deep.equal(['a-call', 'b-nocall', 'c-rec', 'd-free']);
  });

  it(`filters by capability ${TestTypes.UNIT}`, async () => {
    expect(await ids({ capability: 'rec' })).to.deep.equal(['c-rec']);
  });

  it(`filters to unassigned evals ${TestTypes.UNIT}`, async () => {
    expect(await ids({ capability: '_unassigned' })).to.deep.equal(['d-free']);
  });

  it(`filters by the capability's level ${TestTypes.UNIT}`, async () => {
    expect(await ids({ level: 'recommended' })).to.deep.equal(['c-rec']);
    expect(await ids({ level: 'required' })).to.deep.equal(['a-call', 'b-nocall']);
  });

  it(`filters by polarity ${TestTypes.UNIT}`, async () => {
    expect(await ids({ polarity: 'no-call' })).to.deep.equal(['b-nocall']);
  });

  it(`filters by origin ${TestTypes.UNIT}`, async () => {
    expect(await ids({ origin: 'thread-export' })).to.deep.equal(['a-call']);
  });

  it(`filters by text on id, name or tool, ignoring case ${TestTypes.UNIT}`, async () => {
    expect(await ids({ q: 'LOOSE' })).to.deep.equal(['d-free']);
  });

  it(`combines filters ${TestTypes.UNIT}`, async () => {
    expect(await ids({ capability: 'req', polarity: 'call' })).to.deep.equal(['a-call']);
  });

  it(`always includes files that failed to load, so they are not silently hidden ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({ files: { '/data/evals/broken.yaml': 'id: [' } });
    const view = await listEvals(store, { ...emptyFilters(), q: 'zzz' });
    expect(view.invalid.map((i) => i.id)).to.deep.equal(['broken']);
  });

  it(`reports each row's validation status ${TestTypes.UNIT}`, async () => {
    const view = await listEvals(await seed(), emptyFilters());
    expect(view.rows[0]?.validation).to.equal('not-validated');
  });
});

describe('evalEditor', () => {
  it(`reports an eval that does not exist as missing ${TestTypes.UNIT}`, async () => {
    expect((await evalEditor(await seed(), 'nope')).state).to.equal('missing');
  });

  it(`shows the saved eval, its YAML and its capability's level ${TestTypes.UNIT}`, async () => {
    const view = await evalEditor(await seed(), 'c-rec');
    if (view.state !== 'ok') throw new Error('expected ok');
    expect(view.draft.id).to.equal('c-rec');
    expect(view.yaml).to.contain('id: c-rec');
    expect(view.level).to.equal('recommended');
  });

  it(`shows an imported draft unsaved, with the redactions that were applied ${TestTypes.UNIT}`, async () => {
    const draft = {
      ...emptyEvalDraft(),
      id: 'thread-abc-2',
      name: 'Imported',
      originKind: 'thread-export',
      originRef: 'p/abc#2',
    };
    const view = await evalEditor(await seed(), null, {
      draft,
      redactions: [{ kind: 'api-key', path: 'turns[0].text' }],
    });
    if (view.state !== 'ok') throw new Error('expected ok');
    expect(view.isNew).to.equal(true);
    expect(view.draft.originRef).to.equal('p/abc#2');
    expect(view.redactions).to.deep.equal([{ kind: 'api-key', path: 'turns[0].text' }]);
  });

  it(`still blocks saving an imported draft until it passes lint ${TestTypes.UNIT}`, async () => {
    const draft = {
      ...emptyEvalDraft(),
      id: 'thread-abc-2',
      originKind: 'thread-export',
      originRef: 'p/abc#2',
    };
    const view = await evalEditor(await seed(), null, { draft });
    expect(view.state === 'ok' && view.lint.blocksSave).to.equal(true);
  });

  it(`lists the other evals in the same capability as siblings ${TestTypes.UNIT}`, async () => {
    const view = await evalEditor(await seed(), 'a-call');
    expect(view.state === 'ok' && view.siblings.map((s) => [s.id, s.polarity])).to.deep.equal([
      ['b-nocall', 'no-call'],
    ]);
  });

  it(`opens an eval whose file is invalid with its error and text, so it can be fixed ${TestTypes.UNIT}`, async () => {
    const store = await seedStore({ files: { '/data/evals/odd.yaml': 'id: odd\nname: Odd\n' } });
    const view = await evalEditor(store, 'odd');
    if (view.state !== 'ok') throw new Error('expected ok');
    expect(view.loadError?.text).to.contain('name: Odd');
    expect(view.loadError?.message).to.contain('purpose');
  });

  it(`applies an add-turn action to the posted draft without saving ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    const posted = entriesOf(evalToDraft(makeEval({ id: 'a-call' })));
    const view = await evalEditor(store, 'a-call', { entries: posted, action: 'add-user' });
    expect(view.state === 'ok' && view.draft.turns).to.have.length(2);
  });

  it(`returns past runs and validation status for the eval ${TestTypes.UNIT}`, async () => {
    const ev = makeEval({ id: 'a-call', capability: 'req' });
    const store = await seedStore({
      capabilities: [makeCapability({ id: 'req' })],
      evals: [ev],
      files: {
        '/data/reports/r1.yaml':
          'runId: r1\nmodel: m\nstartedAt: "2026-01-01"\nresults:\n  - evalId: a-call\n    trials: [true, false]\n',
        '/data/validation.yaml': `evals:\n  a-call:\n    status: valid\n    hash: ${contentHash(ev)}\n    checkedAt: x\n`,
      },
    });
    const view = await evalEditor(store, 'a-call');
    if (view.state !== 'ok') throw new Error('expected ok');
    expect(view.pastRuns.map((r) => [r.runId, r.passed, r.total])).to.deep.equal([['r1', 1, 2]]);
    expect(view.validation).to.equal('valid');
  });
});

describe('saveEval', () => {
  const draftOf = (over: Partial<EvalDraft> = {}): EvalDraft => ({
    ...evalToDraft(makeEval({ id: 'new-one', capability: 'req' })),
    ...over,
  });

  it(`saves a new eval and returns its id ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    const result = await saveEval(store, null, entriesOf(draftOf()));
    expect(result).to.deep.equal({ ok: true, id: 'new-one' });
    expect((await store.readEval('new-one')).state).to.equal('ok');
  });

  it(`blocks saving on a critical lint finding and keeps what was typed ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    const result = await saveEval(store, null, entriesOf(draftOf({ name: '' })));
    expect(result.ok).to.equal(false);
    if (result.ok || result.view.state !== 'ok') throw new Error('expected a re-rendered form');
    expect(result.view.draft.purpose).to.contain('Nested JSON');
    expect((await store.readEval('new-one')).state).to.equal('missing');
  });

  it(`saves despite warnings ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    const result = await saveEval(store, null, entriesOf(draftOf({ capability: '' })));
    expect(result.ok).to.equal(true);
  });

  it(`blocks saving text that looks like a secret ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    const draft = draftOf();
    draft.turns[0] = {
      kind: 'user',
      text: 'my key is sk-abcdefghijklmnop1234',
      tool: '',
      args: '{}',
      result: 'null',
    };
    expect((await saveEval(store, null, entriesOf(draft))).ok).to.equal(false);
  });

  it(`refuses an id that another eval already uses ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    expect((await saveEval(store, null, entriesOf(draftOf({ id: 'a-call' })))).ok).to.equal(false);
  });

  it(`renames the file when the id changes ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    const posted = entriesOf(
      evalToDraft(
        makeEval({ id: 'a-call', capability: 'req', origin: { kind: 'thread-export', ref: 't1' } }),
      ),
    ).map(([k, v]): [string, string] => (k === 'id' ? [k, 'a-call-renamed'] : [k, v]));
    expect((await saveEval(store, 'a-call', posted)).ok).to.equal(true);
    expect((await store.readEval('a-call')).state).to.equal('missing');
    expect((await store.readEval('a-call-renamed')).state).to.equal('ok');
  });

  it(`overwrites in place when editing without changing the id ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    const posted = entriesOf(draftOf({ id: 'c-rec', name: 'Edited name' }));
    expect((await saveEval(store, 'c-rec', posted)).ok).to.equal(true);
    const saved = await store.readEval('c-rec');
    expect(saved.state === 'ok' && saved.eval.name).to.equal('Edited name');
  });
});

describe('deleteEvalById', () => {
  it(`removes the eval ${TestTypes.UNIT}`, async () => {
    const store = await seed();
    await deleteEvalById(store, 'd-free');
    expect((await store.readEval('d-free')).state).to.equal('missing');
  });
});
