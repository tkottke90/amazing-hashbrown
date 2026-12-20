import { expect } from 'chai';
import { lintDraft, type LintContext } from './lint.js';
import { emptyEvalDraft, evalToDraft, type EvalDraft } from './draft.js';
import { makeEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const neg = (id: string) =>
  makeEval({ id, expect: { type: 'tool-call', tool: 't', shouldCall: false, argChecks: [] } });

const ctx = (over: Partial<LintContext> = {}): LintContext => ({
  capabilityIds: ['tool-args-nested'],
  existingIds: [],
  siblings: [neg('s1')],
  ...over,
});
const clean = (): EvalDraft => evalToDraft(makeEval());
const crit = (draft: EvalDraft, c = ctx()) =>
  lintDraft(draft, c).findings.filter((f) => f.level === 'crit');
const warn = (draft: EvalDraft, c = ctx()) =>
  lintDraft(draft, c).findings.filter((f) => f.level === 'warn');

describe('lintDraft', () => {
  it(`passes a clean eval with nothing that blocks saving ${TestTypes.UNIT}`, () => {
    const result = lintDraft(clean(), ctx());
    expect(result.blocksSave).to.equal(false);
    expect(result.findings.filter((f) => f.level !== 'good')).to.deep.equal([]);
  });

  it(`blocks saving an empty draft ${TestTypes.UNIT}`, () => {
    expect(lintDraft(emptyEvalDraft(), ctx()).blocksSave).to.equal(true);
  });

  it(`requires a name ${TestTypes.UNIT}`, () => {
    expect(
      crit({ ...clean(), name: ' ' })
        .map((f) => f.message)
        .join(),
    ).to.match(/name/i);
  });

  it(`requires a purpose, per the EDD rule ${TestTypes.UNIT}`, () => {
    expect(
      crit({ ...clean(), purpose: '' })
        .map((f) => f.message)
        .join(),
    ).to.match(/purpose/i);
  });

  it(`only warns when the purpose is short, leaving the draft saveable ${TestTypes.UNIT}`, () => {
    const result = lintDraft({ ...clean(), purpose: 'Makes sure it works well.' }, ctx());
    expect(result.blocksSave).to.equal(false);
    expect(result.findings.some((f) => f.level === 'warn' && /purpose/i.test(f.message))).to.equal(
      true,
    );
  });

  it(`warns when the purpose restates the test instead of the reason ${TestTypes.UNIT}`, () => {
    const purpose =
      'Tests that the model calls the tool, because weaker providers answer in text and skip the call entirely.';
    expect(warn({ ...clean(), purpose }).some((f) => /restat/i.test(f.message))).to.equal(true);
  });

  it(`requires an expected tool ${TestTypes.UNIT}`, () => {
    expect(
      crit({ ...clean(), tool: '' })
        .map((f) => f.message)
        .join(),
    ).to.match(/tool/i);
  });

  it(`rejects a malformed id ${TestTypes.UNIT}`, () => {
    expect(
      crit({ ...clean(), id: 'Not Valid' })
        .map((f) => f.message)
        .join(),
    ).to.match(/id/i);
  });

  it(`rejects an id another eval already uses ${TestTypes.UNIT}`, () => {
    expect(
      crit(clean(), ctx({ existingIds: ['nested-args-wiki-create'] }))
        .map((f) => f.message)
        .join(),
    ).to.match(/already/i);
  });

  it(`rejects a capability that does not exist ${TestTypes.UNIT}`, () => {
    expect(
      crit({ ...clean(), capability: 'ghost' })
        .map((f) => f.message)
        .join(),
    ).to.match(/capability/i);
  });

  it(`only warns when the eval is unassigned ${TestTypes.UNIT}`, () => {
    const result = lintDraft({ ...clean(), capability: '' }, ctx());
    expect(result.blocksSave).to.equal(false);
    expect(
      result.findings.some((f) => f.level === 'warn' && /capability/i.test(f.message)),
    ).to.equal(true);
  });

  it(`requires the conversation to open with a user turn ${TestTypes.UNIT}`, () => {
    const draft = clean();
    draft.turns = [{ kind: 'tool', text: '', tool: 't', args: '{}', result: '{}' }, ...draft.turns];
    expect(
      crit(draft)
        .map((f) => f.message)
        .join(),
    ).to.match(/open with a user turn/i);
  });

  it(`checks the JSON in seeded tool turns ${TestTypes.UNIT}`, () => {
    const draft = clean();
    draft.turns.push({ kind: 'tool', text: '', tool: 'wiki_locate', args: '{nope', result: '{}' });
    expect(
      crit(draft)
        .map((f) => f.message)
        .join(),
    ).to.match(/args are not valid JSON/i);
  });

  it(`warns that argument checks are ignored on a should-not-call eval ${TestTypes.UNIT}`, () => {
    const draft = {
      ...clean(),
      shouldNotCall: true,
      argChecks: [{ path: 'a', match: 'exists', value: '' }],
    };
    expect(warn(draft).some((f) => /ignored/i.test(f.message))).to.equal(true);
  });

  it(`requires a path, and a value unless the check is "exists" ${TestTypes.UNIT}`, () => {
    const draft = {
      ...clean(),
      argChecks: [
        { path: '', match: 'exists', value: '' },
        { path: 'wiki', match: 'equals', value: '' },
      ],
    };
    const messages = crit(draft)
      .map((f) => f.message)
      .join('|');
    expect(messages).to.match(/path is empty/i);
    expect(messages).to.match(/needs a value/i);
  });

  for (const [label, text] of [
    ['an email address', 'mail me at someone@example.com'],
    ['an OpenAI-style key', 'use sk-abcdefghijklmnop1234'],
    ['a bearer token', 'Authorization: Bearer abcdefghijklmnopqrstu'],
  ] as const) {
    it(`blocks saving text containing ${label} ${TestTypes.UNIT}`, () => {
      const draft = clean();
      draft.turns[0] = { kind: 'user', text, tool: '', args: '{}', result: 'null' };
      expect(lintDraft(draft, ctx()).blocksSave).to.equal(true);
    });
  }

  it(`warns when a should-call eval has no should-not-call sibling ${TestTypes.UNIT}`, () => {
    const result = warn(clean(), ctx({ siblings: [makeEval({ id: 's1' })] }));
    expect(result.some((f) => /should-not-call/i.test(f.message))).to.equal(true);
  });

  it(`does not ask a should-not-call eval for its own counterpart ${TestTypes.UNIT}`, () => {
    const draft = { ...clean(), shouldNotCall: true };
    expect(
      warn(draft, ctx({ siblings: [] })).some((f) =>
        /counterpart|should-not-call/i.test(f.message),
      ),
    ).to.equal(false);
  });
});
