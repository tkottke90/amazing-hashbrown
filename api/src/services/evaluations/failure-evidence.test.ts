import { describe, it } from 'mocha';
import { expect } from 'chai';
import { failureEvidenceFrom } from './failure-evidence.js';

describe('failureEvidenceFrom', () => {
  it('reads the expected tool and the tools actually called from a tool-call result [unit]', () => {
    expect(
      failureEvidenceFrom({
        type: 'tool-call',
        expectedTool: 'wiki_search',
        toolCalled: null,
        calledTools: ['wiki_locate'],
      }),
    ).to.deep.equal({
      expectedTool: 'wiki_search',
      toolCallNames: ['wiki_locate'],
      proseQuestion: false,
    });
  });

  it('falls back to toolCalled for results recorded before calledTools existed [unit]', () => {
    expect(failureEvidenceFrom({ expectedTool: 'a', toolCalled: 'b' }).toolCallNames).to.deep.equal(
      ['b'],
    );
  });

  it('flags a question asked in prose [unit]', () => {
    expect(
      failureEvidenceFrom({ expectedTool: 'ask_user', proseQuestion: { raw: 'Which one?' } })
        .proseQuestion,
    ).to.equal(true);
  });

  it('reads tool names from a skill Scenario result [unit]', () => {
    expect(
      failureEvidenceFrom({ toolCalls: [{ name: 'read_file' }, { nope: 1 }] }).toolCallNames,
    ).to.deep.equal(['read_file']);
  });

  it('treats unrecognised or missing details as no evidence rather than throwing [unit]', () => {
    for (const bad of [undefined, null, 'text', 4, [], { calledTools: 'x', toolCalls: 3 }]) {
      expect(failureEvidenceFrom(bad)).to.deep.equal({
        expectedTool: null,
        toolCallNames: [],
        proseQuestion: false,
      });
    }
  });
});
