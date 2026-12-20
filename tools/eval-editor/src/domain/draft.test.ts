import { expect } from 'chai';
import {
  applyDraftAction,
  capabilityDraftFromEntries,
  capabilityToDraft,
  draftToCapability,
  draftToEval,
  evalDraftFromEntries,
  evalToDraft,
  emptyEvalDraft,
} from './draft.js';
import { makeCapability, makeEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const entries = (o: Record<string, string>): [string, string][] => Object.entries(o);

describe('eval drafts', () => {
  it(`round-trips an eval through its draft ${TestTypes.UNIT}`, () => {
    const original = makeEval({
      input: [
        { kind: 'user', text: 'one' },
        { kind: 'tool', tool: 'wiki_locate', args: { q: 'x' }, result: { hits: [1] } },
        { kind: 'user', text: 'two' },
      ],
      expect: {
        type: 'tool-call',
        tool: 'wiki_create_page',
        shouldCall: false,
        argChecks: [
          { path: 'wiki', match: 'equals', value: 'user' },
          { path: 'body', match: 'exists' },
        ],
      },
    });
    const result = draftToEval(evalToDraft(original));
    expect(result.ok && result.value).to.deep.equal(original);
  });

  it(`parses flat form fields, treating a missing checkbox as should-call ${TestTypes.UNIT}`, () => {
    const draft = evalDraftFromEntries(
      entries({
        id: 'x',
        name: 'n',
        purpose: 'p',
        capability: 'c',
        originKind: 'hand-written',
        originRef: '',
        tool: 'wiki_locate',
        'turn.0.kind': 'user',
        'turn.0.text': 'hello',
      }),
    );
    expect(draft.shouldNotCall).to.equal(false);
    expect(draft.turns).to.have.length(1);
  });

  it(`compacts sparse indices after a turn was removed ${TestTypes.UNIT}`, () => {
    const draft = evalDraftFromEntries(
      entries({
        'turn.0.kind': 'user',
        'turn.0.text': 'a',
        'turn.3.kind': 'user',
        'turn.3.text': 'b',
      }),
    );
    expect(draft.turns.map((t) => t.text)).to.deep.equal(['a', 'b']);
  });

  it(`orders turns numerically, not as strings ${TestTypes.UNIT}`, () => {
    const flat: Record<string, string> = {};
    for (let i = 0; i < 12; i++) {
      flat[`turn.${i}.kind`] = 'user';
      flat[`turn.${i}.text`] = String(i);
    }
    const draft = evalDraftFromEntries(entries(flat));
    expect(draft.turns.map((t) => t.text).slice(9)).to.deep.equal(['9', '10', '11']);
  });

  it(`reports invalid JSON in a tool turn against that turn's field ${TestTypes.UNIT}`, () => {
    const draft = emptyEvalDraft();
    draft.turns.push({ kind: 'tool', text: '', tool: 'wiki_locate', args: '{oops', result: '{}' });
    const result = draftToEval(draft);
    expect(result.ok).to.equal(false);
    if (!result.ok) expect(result.errors['turn.1.args']).to.contain('JSON');
  });

  it(`requires tool-turn args to be a JSON object ${TestTypes.UNIT}`, () => {
    const draft = emptyEvalDraft();
    draft.turns.push({ kind: 'tool', text: '', tool: 'wiki_locate', args: '[1]', result: '{}' });
    const result = draftToEval(draft);
    expect(result.ok).to.equal(false);
    if (!result.ok) expect(result.errors['turn.1.args']).to.contain('object');
  });

  it(`maps schema errors back to the form field names ${TestTypes.UNIT}`, () => {
    const draft = evalToDraft(makeEval());
    draft.name = '';
    draft.tool = '';
    draft.argChecks.push({ path: '', match: 'exists', value: '' });
    const result = draftToEval(draft);
    expect(result.ok).to.equal(false);
    if (!result.ok)
      expect(Object.keys(result.errors)).to.include.members(['name', 'tool', 'check.0.path']);
  });

  it(`treats an empty capability as unassigned ${TestTypes.UNIT}`, () => {
    const draft = evalToDraft(makeEval());
    draft.capability = '';
    const result = draftToEval(draft);
    expect(result.ok && 'capability' in result.value).to.equal(false);
  });

  it(`drops the value of an exists check ${TestTypes.UNIT}`, () => {
    const draft = evalToDraft(makeEval());
    draft.argChecks.push({ path: 'body', match: 'exists', value: 'leftover' });
    const result = draftToEval(draft);
    expect(result.ok && result.value.expect.argChecks[0]).to.deep.equal({
      path: 'body',
      match: 'exists',
    });
  });
});

describe('capability drafts', () => {
  it(`round-trips a capability through its draft ${TestTypes.UNIT}`, () => {
    const original = makeCapability({ dependsOn: ['a', 'b'], required: false, threshold: 60 });
    const result = draftToCapability(capabilityToDraft(original));
    expect(result.ok && result.value).to.deep.equal(original);
  });

  it(`collects repeated dependsOn checkboxes ${TestTypes.UNIT}`, () => {
    const draft = capabilityDraftFromEntries([
      ['id', 'x'],
      ['dependsOn', 'a'],
      ['dependsOn', 'b'],
    ]);
    expect(draft.dependsOn).to.deep.equal(['a', 'b']);
  });

  it(`turns a non-numeric count into a field error, not an exception ${TestTypes.UNIT}`, () => {
    const draft = capabilityToDraft(makeCapability());
    draft.trials = 'three';
    const result = draftToCapability(draft);
    expect(result.ok).to.equal(false);
    if (!result.ok) expect(result.errors['trials']).to.contain('whole number');
  });

  it(`reads the Level radio as required true or false ${TestTypes.UNIT}`, () => {
    const required = capabilityDraftFromEntries([['required', 'true']]);
    const recommended = capabilityDraftFromEntries([['required', 'false']]);
    expect([required.required, recommended.required]).to.deep.equal([true, false]);
  });
});

describe('applyDraftAction', () => {
  it(`adds a user turn, a tool turn and an argument check ${TestTypes.UNIT}`, () => {
    let draft = emptyEvalDraft();
    draft = applyDraftAction(draft, 'add-user');
    draft = applyDraftAction(draft, 'add-tool');
    draft = applyDraftAction(draft, 'add-check');
    expect(draft.turns.map((t) => t.kind)).to.deep.equal(['user', 'user', 'tool']);
    expect(draft.argChecks).to.have.length(1);
  });

  it(`removes the turn or check at the given index ${TestTypes.UNIT}`, () => {
    let draft = emptyEvalDraft();
    draft = applyDraftAction(draft, 'add-user');
    draft.turns[1]!.text = 'second';
    draft = applyDraftAction(draft, 'remove-turn:0');
    expect(draft.turns.map((t) => t.text)).to.deep.equal(['second']);
    draft = applyDraftAction(applyDraftAction(draft, 'add-check'), 'remove-check:0');
    expect(draft.argChecks).to.deep.equal([]);
  });

  it(`leaves the draft unchanged for an unknown or out-of-range action ${TestTypes.UNIT}`, () => {
    const draft = emptyEvalDraft();
    expect(applyDraftAction(draft, 'nonsense')).to.deep.equal(draft);
    expect(applyDraftAction(draft, 'remove-turn:9')).to.deep.equal(draft);
  });

  it(`never mutates the draft it was given ${TestTypes.UNIT}`, () => {
    const draft = emptyEvalDraft();
    applyDraftAction(draft, 'add-user');
    expect(draft.turns).to.have.length(1);
  });
});
