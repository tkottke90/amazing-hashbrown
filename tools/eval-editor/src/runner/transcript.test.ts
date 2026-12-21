import { expect } from 'chai';
import { categoryFor, describeTrial } from './transcript.js';
import { TestTypes } from '../test-support/tags.js';

const failedCheck = { path: 'tags', match: 'contains', expected: 'groceries', passed: false };

describe('describeTrial', () => {
  it(`shows the arguments of the call that failed a check, so "got undefined" can be explained ${TestTypes.UNIT}`, () => {
    const text = describeTrial(
      {
        type: 'tool-call',
        expectedTool: 'wiki_create_page',
        calledTools: ['wiki_create_page'],
        matchedArgs: { title: 'Weekly groceries', corpus: { raw: 'milk' } },
        fieldResults: [failedCheck],
      },
      '',
    );
    expect(text).to.contain('Called: wiki_create_page');
    expect(text).to.contain('Arguments: {"title":"Weekly groceries","corpus":{"raw":"milk"}}');
    expect(text).to.contain('Check failed: tags contains "groceries"');
  });

  it(`says there was no tool call and keeps the model's reply ${TestTypes.UNIT}`, () => {
    const text = describeTrial(
      { type: 'tool-call', expectedTool: 'ask_user', calledTools: [], fieldResults: [] },
      'Which page do you mean',
    );
    expect(text).to.equal('Expected: ask_user\nCalled: no tool call\n\nWhich page do you mean');
  });

  it(`omits the arguments line when no call matched the expected tool ${TestTypes.UNIT}`, () => {
    const text = describeTrial(
      { type: 'tool-call', expectedTool: 'a', calledTools: ['b'], fieldResults: [] },
      '',
    );
    expect(text).to.not.contain('Arguments');
  });
});

describe('categoryFor', () => {
  const noCall = { type: 'tool-call', calledTools: [] as string[] };

  it(`keeps the harness's own category ${TestTypes.UNIT}`, () => {
    expect(categoryFor('prose_question', noCall, true)).to.equal('prose_question');
  });

  it(`names a missing call when the eval wanted one ${TestTypes.UNIT}`, () => {
    expect(categoryFor(null, noCall, true)).to.equal('no_tool_call');
  });

  it(`leaves other failures uncategorised ${TestTypes.UNIT}`, () => {
    expect(categoryFor(null, { type: 'tool-call', calledTools: ['b'] }, true)).to.equal(null);
    expect(categoryFor(null, noCall, false)).to.equal(null);
    expect(categoryFor(null, { type: 'deterministic' }, true)).to.equal(null);
  });
});
